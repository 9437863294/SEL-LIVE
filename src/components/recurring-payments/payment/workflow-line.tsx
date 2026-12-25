'use client';

import type { CSSProperties } from 'react';
import { AlertTriangle, Check, Circle, Clock3, Minus, X, type LucideIcon } from 'lucide-react';
import type { PaymentObligation, RecurringWorkflowStep } from '@/lib/recurring-payments';
import { currentHandoverOf, durationText, isApprovalStep, workflowProgress, type ProgressStep } from '@/lib/recurring-payments-action-rules';
import { cn } from '@/lib/utils';
import { RpPanel } from '../rp-ui';
import { dateTime } from './format';

const STATE: Record<ProgressStep['state'], { icon: LucideIcon; label: string; mark: string }> = {
  done: { icon: Check, label: 'Done', mark: 'border-emerald-600 bg-emerald-600 text-white' },
  current: { icon: Clock3, label: 'Now', mark: 'border-primary bg-primary text-primary-foreground' },
  waiting: { icon: Circle, label: 'Not started', mark: 'border-border bg-muted text-muted-foreground' },
  skipped: { icon: Minus, label: 'Skipped', mark: 'border-border bg-muted text-muted-foreground' },
  stopped: { icon: X, label: 'Rejected', mark: 'border-rose-600 bg-rose-600 text-white' },
};

/** Every configured step in order: who did it, when and how long it took; who has it now and until when. */
export function WorkflowLine({ payment, workflow, nameOf, now }: { payment: PaymentObligation; workflow: RecurringWorkflowStep[]; nameOf: (id?: string) => string; now: number }) {
  const steps = workflowProgress(payment, workflow, now);
  const handover = currentHandoverOf(payment);
  // Side by side while each step has room for a name; a longer workflow wraps into rows of four.
  const inOneRow = steps.length <= 6;
  return (
    <RpPanel title="Workflow" info="How long a step took is counted in calendar time, from the end of the step before it. Deadlines follow the working hours and holidays in Settings.">
      <ol
        className={cn('grid grid-cols-1 gap-x-4 gap-y-4', inOneRow ? 'md:grid-cols-[repeat(var(--rp-steps),minmax(0,1fr))]' : 'sm:grid-cols-2 lg:grid-cols-4')}
        style={{ '--rp-steps': steps.length } as CSSProperties}
      >
        {steps.map((step, index) => {
          const state = STATE[step.state];
          const Icon = state.icon;
          const isLate = step.state === 'current' && step.deadline !== undefined && step.deadline < now;
          const configured = workflow[index];
          const levels = step.state === 'current' && isApprovalStep(configured) && (payment.approvalLevels?.length || 0) > 1 ? payment.approvalLevels! : [];
          return (
            <li key={step.id} aria-current={step.state === 'current' ? 'step' : undefined} className="flex min-w-0 gap-2.5 md:block">
              <div className="flex shrink-0 items-center gap-2">
                <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full border', state.mark)} aria-hidden="true"><Icon className="h-3.5 w-3.5" /></span>
                {inOneRow && index < steps.length - 1 && <span className={cn('hidden h-0.5 flex-1 rounded-full md:block', step.state === 'done' ? 'bg-emerald-600' : 'bg-border')} aria-hidden="true" />}
              </div>
              <div className="min-w-0 text-xs text-muted-foreground md:mt-2">
                <p className="text-sm font-semibold leading-snug text-foreground">{step.name}</p>
                <p className={cn('mt-0.5', step.state === 'current' && 'font-medium text-foreground')}>
                  {step.state === 'current' ? `With ${step.holders.map(nameOf).filter(Boolean).join(', ') || 'nobody'}` : step.by.length ? step.by.join(', ') : state.label}
                </p>
                {step.at ? <p className="mt-0.5">{step.state === 'stopped' ? 'Rejected ' : ''}{dateTime(step.at)}</p> : null}
                {step.tookMs !== undefined && <p className="mt-0.5">{step.state === 'current' ? `Waiting ${durationText(step.tookMs)}` : `Took ${durationText(step.tookMs)}`}</p>}
                {step.deadline !== undefined && (
                  <p className={cn('mt-0.5 flex items-start gap-1', isLate && 'font-medium text-rose-700')}>
                    {isLate && <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                    <span>{isLate ? 'Was due' : 'Due'} {dateTime(step.deadline)}</span>
                  </p>
                )}
                {step.state === 'current' && handover && <p className="mt-0.5" title={handover.reason}>Handed over by {handover.byName}</p>}
                {step.note && <p className="mt-0.5 line-clamp-3 [overflow-wrap:anywhere]" title={step.note}>{step.note}</p>}
                {levels.length > 0 && (
                  <ul className="mt-1.5 space-y-0.5" aria-label="Approvers">
                    {levels.map((id, level) => {
                      const signed = payment.approvalMode === 'Parallel' ? (payment.approvalCompletedBy || []).includes(id) : level + 1 < Number(payment.currentApprovalLevel || 1);
                      return (
                        <li key={`${id}-${level}`} className="flex items-center gap-1">
                          {signed ? <Check className="h-3 w-3 shrink-0 text-emerald-700" aria-hidden="true" /> : <Circle className="h-3 w-3 shrink-0" aria-hidden="true" />}
                          <span className="min-w-0 truncate">{nameOf(id)}</span>
                          <span className="shrink-0">{signed ? 'approved' : 'to approve'}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </RpPanel>
  );
}
