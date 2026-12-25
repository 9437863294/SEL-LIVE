'use client';

import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { currency, matchApprovalRule, resolveAssignees, type AssigneeResolutionPayment, type RecurringWorkflowStep } from '@/lib/recurring-payments';
import { useRpSettings, useWorkflowSteps } from '../use-rp-data';
import { approvalFields, useApprovalRules, verificationStepOf } from './manual-submission';

export interface PreviewPayment {
  category: string;
  projectId: string;
  projectName: string;
  /** Bill and tax: what the payment settles. */
  gross: number;
  /** What the approval rule is chosen on. */
  netPayable: number;
  ownerId: string;
  verifierId: string;
  approverId: string;
  accountsProcessorId?: string;
}

const isApproval = (step: RecurringWorkflowStep) => step.name.toLowerCase().includes('approval');

function Stop({ number, name, children }: { number: number; name: string; children: ReactNode }) {
  return (
    <li className="flex gap-2.5 text-sm">
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground" aria-hidden="true">{number}</span>
      <div className="min-w-0">
        <p className="font-medium">{name}</p>
        {children}
      </div>
    </li>
  );
}

/**
 * What submitting will do, step by step: who gets the payment first, which approval rule it falls
 * under, who has it after that — with the steps nobody is set for, where it would stop — and how it
 * is then paid, through Expenses.
 */
export function WorkflowPreview({ payment, personName }: { payment: PreviewPayment; personName: (id: string) => string }) {
  const workflow = useWorkflowSteps();
  const { settings } = useRpSettings();
  const { rules, status } = useApprovalRules();
  const first = verificationStepOf(workflow);
  const rule = payment.netPayable > 0
    ? matchApprovalRule(rules, { amount: payment.netPayable, category: payment.category, projectId: payment.projectId, projectName: payment.projectName })
    : undefined;
  const approval = approvalFields(rule);
  const resolved: AssigneeResolutionPayment = {
    assignedTo: payment.ownerId,
    verifierId: payment.verifierId,
    approverId: payment.approverId,
    accountsProcessorId: payment.accountsProcessorId,
    billAmount: payment.gross,
    expectedAmount: payment.gross,
    ...approval,
  };
  const steps = workflow
    .slice(Math.max(0, workflow.findIndex((step) => step.id === first?.id)))
    .map((step) => {
      const levels = isApproval(step) ? approval.approvalLevels : [];
      const people = step.id === first?.id ? [payment.verifierId].filter(Boolean) : levels.length ? levels : resolveAssignees(step, resolved);
      const joined = people.map(personName).join(levels.length && approval.approvalMode === 'Sequential' ? ', then ' : ' or ');
      return { step, people: levels.length && approval.approvalMode === 'Parallel' ? people.map(personName).join(' and ') : joined };
    });

  return (
    <div className="space-y-3">
      <ol className="space-y-2.5">
        {steps.map(({ step, people }, index) => (
          <Stop key={step.id} number={index + 1} name={step.name}>
            {people ? (
              <p className="break-words text-muted-foreground">{people}</p>
            ) : index === 0 ? (
              <p className="text-muted-foreground">Choose a verifier</p>
            ) : (
              <p className="flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Nobody is set for this step</p>
            )}
          </Stop>
        ))}
        <Stop number={steps.length + 1} name="Sent to Expenses">
          <p className="text-muted-foreground">{settings.expense.autoSend ? 'By itself, once approved' : 'By somebody here, once approved'}</p>
        </Stop>
        <Stop number={steps.length + 2} name="Paid">
          <p className="text-muted-foreground">Through Daily Requisition; it shows here by itself</p>
        </Stop>
      </ol>
      <p className="border-t pt-3 text-sm">
        {status === 'loading' ? 'Checking the approval rules…'
          : status === 'error' ? 'The approval rules could not be loaded. They are read again when you save.'
            : payment.netPayable <= 0 ? 'Enter the bill amount to see which approval rule applies.'
              : rule ? <>Approval rule: <span className="font-medium">{rule.name}</span></>
                : `No approval rule covers ${currency(payment.netPayable)}, so the workflow step decides who approves.`}
      </p>
    </div>
  );
}
