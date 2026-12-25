'use client';

import { AlertTriangle } from 'lucide-react';
import {
  matchApprovalRule,
  resolveAssignees,
  resolveEntryAssignees,
  type ApprovalRule,
  type RecurringPaymentMaster,
  type RecurringWorkflowStep,
} from '@/lib/recurring-payments';
import type { User } from '@/lib/types';
import { countOf } from './master-utils';

/** The part of a master (or of one being typed) that decides who its payments go to. */
export type RoutedMaster = Pick<
  Partial<RecurringPaymentMaster>,
  'amount' | 'category' | 'projectId' | 'projectName' | 'assignedTo' | 'backupAssignedTo' | 'verifierId' | 'approverId' | 'accountsProcessorId' | 'approvalConfiguration'
>;

export interface RouteStep {
  id: string;
  name: string;
  people: string[];
  /** How several approvers act: one after another, or all at once. */
  order?: 'Sequential' | 'Parallel';
}

/**
 * Who a payment from this master passes through at its expected amount, worked out by the functions
 * that route the real payment. A bill of a different amount can match a different rule.
 */
export function approvalRoute(master: RoutedMaster, rules: ApprovalRule[], steps: RecurringWorkflowStep[]): { rule: ApprovalRule | undefined; steps: RouteStep[] } {
  const amount = Number(master.amount || 0);
  const rule = matchApprovalRule(rules, { amount, category: master.category, projectId: master.projectId, projectName: master.projectName });
  const payment = {
    assignedTo: master.assignedTo,
    backupAssignedTo: master.backupAssignedTo,
    verifierId: master.verifierId,
    approverId: master.approverId,
    accountsProcessorId: master.accountsProcessorId,
    expectedAmount: amount,
    approvalLevels: rule?.approvers ?? [],
    approvalMode: rule?.mode ?? null,
    approvalCompletedBy: [],
    currentApprovalLevel: rule ? 1 : 0,
  };
  return {
    rule,
    steps: steps
      // Without final accounts verification the payment ends when it is paid.
      .filter((step) => rule?.finalAccountsVerification !== false || !/receipt|closure/i.test(step.name))
      .map((step, index) => {
        const byRule = step.name.toLowerCase().includes('approval') && payment.approvalLevels.length > 0;
        return {
          id: step.id,
          name: step.name,
          people: byRule ? payment.approvalLevels : index === 0 ? resolveEntryAssignees(step, payment) : resolveAssignees(step, payment),
          order: byRule && payment.approvalLevels.length > 1 ? rule?.mode : undefined,
        };
      }),
  };
}

export function ApprovalRoute({ master, rules, steps, users }: { master: RoutedMaster; rules: ApprovalRule[]; steps: RecurringWorkflowStep[]; users: User[] }) {
  const route = approvalRoute(master, rules, steps);
  const nameOf = (id: string) => users.find((user) => user.id === id)?.name || 'Unknown person';
  const nobody = route.steps.filter((step) => !step.people.length).length;
  // Saved with the master, but the payments it raises are matched to a rule by amount, category and
  // project only. Said here so nobody relies on a choice that changes nothing.
  const ignored = master.approvalConfiguration === 'Custom rule' || master.approvalConfiguration === 'No approval';
  return (
    <div className="space-y-3 text-sm">
      <p>
        <span className="text-muted-foreground">Approval rule: </span>
        <span className="font-medium">{route.rule ? route.rule.name : 'None matches; the step’s own people approve'}</span>
      </p>
      <ol className="space-y-2">
        {route.steps.map((step, index) => (
          <li key={step.id} className="flex gap-2.5">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold tabular-nums" aria-hidden="true">{index + 1}</span>
            <span className="min-w-0">
              <span className="block font-medium">{step.name}</span>
              {step.people.length ? (
                <span className="block break-words text-muted-foreground">
                  {step.people.map(nameOf).join(step.order === 'Sequential' ? ', then ' : ', ')}
                  {step.order === 'Parallel' ? ' (all must approve)' : ''}
                </span>
              ) : (
                <span className="flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Nobody is set</span>
              )}
            </span>
          </li>
        ))}
      </ol>
      {nobody > 0 && (
        <p className="text-xs text-amber-700">
          A payment cannot move into {nobody === 1 ? 'a step' : countOf(nobody, 'step')} with nobody on it. Choose the person on the master, or in Settings › Workflow.
        </p>
      )}
      {ignored && (
        <p className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          “{master.approvalConfiguration}” is saved with the master, but its payments follow the route shown here.
        </p>
      )}
    </div>
  );
}
