'use client';

/**
 * Settings › Workflow: the steps every bill goes through, who holds each, and what they may do. Paying
 * it is not one of them: after the last step it goes to Expenses, which the end piece shows.
 */

import { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import Link from 'next/link';
import { GitBranch, Plus } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { SettingsNotice } from '@/components/settings/settings-ui';
import { Button } from '@/components/ui/button';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import {
  canSendToExpenses,
  isOpenObligation,
  RP_COLLECTIONS,
  savedBillSteps,
  type PaymentObligation,
  type RecurringWorkflowStep,
} from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { RpFindings, type RpFinding } from './rp-ui';
import { RpSettingsPage, SaveActions, UnsavedBadge } from './settings/settings-frame';
import { listInWords, plural } from './settings/settings-summary';
import { retiredParts, stepProblem, workflowGaps } from './settings/workflow-checks';
import { WorkflowEnd } from './settings/workflow-end';
import { WorkflowStepCard } from './settings/workflow-step-card';
import { useObligations } from './use-rp-data';

const WORKFLOW_DOC = 'recurring-payments-workflow';

export default function RecurringWorkflowConfiguration() {
  const { toast } = useToast();
  const { can } = useAuthorization();
  const { user } = useAuth();
  const organizationId = user?.organizationId || 'default';
  const canEdit = can('Edit Workflow', 'Recurring Payments.Settings');
  const { rows: payments, loading: paymentsLoading, error: paymentsFailed } = useObligations();
  const [steps, setSteps] = useState<RecurringWorkflowStep[]>([]);
  /** What the live workflow holds: compared against to spot edits, and steps removed in this edit. */
  const [savedSteps, setSavedSteps] = useState<RecurringWorkflowStep[]>([]);
  /** Payment steps and actions still stored from before payments moved to Expenses. Saving drops them. */
  const [retired, setRetired] = useState<ReturnType<typeof retiredParts>>(null);
  const [loading, setLoading] = useState(true);
  // A failed load leaves `steps` empty; saving that would write `steps: []` over the live workflow,
  // so a failed load holds Save back instead.
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [openIds, setOpenIds] = useState<string[]>([]);

  useEffect(() => {
    let live = true;
    getDoc(doc(db, 'workflows', WORKFLOW_DOC))
      .then((snapshot) => {
        if (!live) return;
        const stored = snapshot.data()?.steps as RecurringWorkflowStep[] | undefined;
        const loaded = savedBillSteps(stored).map((step) => ({
          ...step,
          description: step.description || '',
          tat: Number(step.tat) || 1,
          actions: step.actions || [],
          assignedTo: step.assignedTo || [],
          uploadRequired: step.uploadRequired === true,
        }));
        setSteps(loaded);
        setSavedSteps(loaded);
        setRetired(retiredParts((stored ?? []).map((step) => ({ ...step, actions: step.actions || [] }))));
      })
      .catch(() => live && setLoadFailed(true))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, []);

  const waitingAt = useMemo(() => {
    if (paymentsLoading || paymentsFailed) return null;
    const counts = new Map<string, number>();
    for (const payment of payments) {
      if (payment.currentStepId && isOpenObligation(payment)) counts.set(payment.currentStepId, (counts.get(payment.currentStepId) ?? 0) + 1);
    }
    return counts;
  }, [payments, paymentsFailed, paymentsLoading]);

  const dirty = JSON.stringify(steps) !== JSON.stringify(savedSteps);
  const removed = savedSteps.filter((saved) => !steps.some((step) => step.id === saved.id));
  // Left at a step that is gone, mostly one that recorded the payment. Expense Requests lists the same ones.
  const adrift = waitingAt ? payments.filter((payment) => payment.currentStepId && canSendToExpenses(payment, [...steps, ...savedSteps])).length : 0;

  const findings: RpFinding[] = [
    ...steps.flatMap((step, index) => {
      const problem = stepProblem(step);
      return problem ? [{ key: `problem-${step.id}`, tone: 'danger' as const, mark: String(index + 1), title: step.name.trim() || 'Unnamed step', detail: problem }] : [];
    }),
    ...removed
      .filter((step) => waitingAt?.get(step.id))
      .map((step) => ({ key: `removed-${step.id}`, tone: 'danger' as const, title: `“${step.name}” still holds ${plural(waitingAt!.get(step.id)!, 'payment')}`, detail: 'Work or cancel them before removing the step.' })),
    ...(adrift
      ? [{
          key: 'adrift',
          tone: 'warning' as const,
          title: `${plural(adrift, 'payment')} at a step that no longer exists`,
          detail: 'They are under Expense Requests. Send each one, or link the request already raised for it.',
          action: <Link href="/recurring-payments/expense-requests" className="font-medium text-primary hover:underline">Expense Requests</Link>,
        }]
      : []),
    ...(steps.length ? workflowGaps(steps).map((gap) => ({ ...gap, tone: 'warning' as const })) : []),
  ];

  const update = (id: string, patch: Partial<RecurringWorkflowStep>) => setSteps((current) => current.map((step) => (step.id === id ? { ...step, ...patch } : step)));
  const addStep = () => {
    const id = crypto.randomUUID();
    setSteps((current) => [...current, { id, name: `New step ${current.length + 1}`, description: '', tat: 8, assignmentType: 'User-based', assignedTo: [], actions: ['Approve'], uploadRequired: false }]);
    setOpenIds((current) => [...current, id]);
  };
  // Step ids are stable identifiers persisted on live payments (currentStepId, workflowHistory,
  // documentReferences) — never renumber them on move, delete or save, or a payment sitting at a later
  // step would silently be read as being at whatever step now carries that id.
  const removeStep = (id: string) => setSteps((current) => current.filter((step) => step.id !== id));
  const moveStep = (index: number, by: number) =>
    setSteps((current) => {
      const next = [...current];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    });

  async function save() {
    if (loadFailed || !canEdit) return;
    if (!steps.length) return toast({ title: 'The workflow needs at least one step', variant: 'destructive' });
    const wrong = steps.find((step) => stepProblem(step));
    if (wrong) {
      setOpenIds((current) => [...new Set([...current, wrong.id])]);
      return toast({ title: `Correct “${wrong.name.trim() || 'the unnamed step'}” first`, description: stepProblem(wrong)!, variant: 'destructive' });
    }
    setSaving(true);
    try {
      // A step deleted while open payments sit on it would strand them on a step that no longer
      // exists. Read afresh, not from the counts above. Scoped to this organization's payments, as
      // every payments query in the module is — the live security rules are written for that. The
      // workflow document is shared by every organization, so with more than one in use this check
      // cannot see the others' payments.
      if (removed.length) {
        const snapshot = await getDocs(query(collection(db, RP_COLLECTIONS.payments), where('organizationId', '==', organizationId)));
        const stranded = snapshot.docs
          .map((item) => item.data() as PaymentObligation)
          .filter((payment) => payment.deleted !== true && payment.currentStepId && removed.some((step) => step.id === payment.currentStepId) && isOpenObligation(payment));
        if (stranded.length) {
          const counts = removed
            .map((step) => ({ name: step.name, count: stranded.filter((payment) => payment.currentStepId === step.id).length }))
            .filter((item) => item.count);
          return toast({
            title: 'Open payments are still on a removed step',
            description: `${listInWords(counts.map((item) => `${item.count} on “${item.name}”`))}. Work or cancel them before removing the step.`,
            variant: 'destructive',
          });
        }
      }
      await setDoc(doc(db, 'workflows', WORKFLOW_DOC), { module: 'Recurring Payments', steps, updatedAt: serverTimestamp() });
      logRecurringActivity(user, 'Update Workflow', {
        steps: steps.map((step) => step.name),
        added: steps.filter((step) => !savedSteps.some((saved) => saved.id === step.id)).map((step) => step.name),
        removed: [...removed, ...(retired?.steps ?? [])].map((step) => step.name),
        edited: steps
          .filter((step) => {
            const saved = savedSteps.find((item) => item.id === step.id);
            return saved && JSON.stringify(saved) !== JSON.stringify(step);
          })
          .map((step) => step.name),
      });
      setSavedSteps(steps);
      setRetired(null);
      toast({ title: 'Workflow saved' });
    } catch {
      toast({ title: 'The workflow could not be saved', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <RpSettingsPage
      title="Workflow"
      icon={GitBranch}
      loading={loading}
      failed={loadFailed}
      allowed={can('View Workflow', 'Recurring Payments.Settings')}
      readOnly={!canEdit && 'You can view the workflow. Changing it needs Edit Workflow on Recurring Payments › Settings.'}
      badge={<UnsavedBadge show={dirty} />}
      actions={
        canEdit ? (
          <>
            <Button variant="outline" onClick={addStep} disabled={loadFailed}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Add step
            </Button>
            <SaveActions label="Save workflow" dirty={dirty} saving={saving} disabled={loadFailed || !steps.length} onSave={() => void save()} onReset={() => setSteps(savedSteps)} />
          </>
        ) : undefined
      }
    >
      {!loadFailed && (
        <>
          {retired && (
            <SettingsNotice
              title="Payments now go through Expenses"
              action={canEdit ? <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void save()}>{dirty ? 'Save workflow' : 'Drop them now'}</Button> : undefined}
            >
              {retired.steps.length > 0 && `${listInWords(retired.steps.map((step) => `“${step.name}”`))} ${retired.steps.length === 1 ? 'is' : 'are'} no longer used and ${retired.steps.length === 1 ? 'is' : 'are'} dropped when you save. `}
              {retired.trimmed.length > 0 && `The payment actions of ${listInWords(retired.trimmed.map((name) => `“${name}”`))} are dropped when you save.`}
            </SettingsNotice>
          )}
          <RpFindings
            findings={findings}
            empty="Every step has somebody to hold it and an action that moves the payment on."
            info="A payment enters the first step as soon as it is raised, and each next step when the one before it is completed. After the last one it goes to Expenses."
          />
          <div className="space-y-3">
            {steps.map((step, index) => (
              <WorkflowStepCard
                key={step.id}
                step={step}
                index={index}
                steps={steps}
                waiting={waitingAt ? waitingAt.get(step.id) ?? 0 : undefined}
                canEdit={canEdit}
                open={openIds.includes(step.id)}
                onToggle={() => setOpenIds((current) => (current.includes(step.id) ? current.filter((id) => id !== step.id) : [...current, step.id]))}
                onChange={(patch) => update(step.id, patch)}
                onMove={(by) => moveStep(index, by)}
                onRemove={() => removeStep(step.id)}
              />
            ))}
            <WorkflowEnd />
          </div>
        </>
      )}
    </RpSettingsPage>
  );
}
