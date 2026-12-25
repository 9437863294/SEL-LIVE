'use client';

import type { CSSProperties, ReactNode } from 'react';
import { AlertTriangle, Check, Circle, Clock3, Minus, X, type LucideIcon } from 'lucide-react';
import { currency, type PaymentObligation, type RecurringWorkflowStep } from '@/lib/recurring-payments';
import {
  currentHandoverOf, durationText, expenseJourney, isApprovalStep, workflowProgress, type JourneyStop, type ProgressStep,
} from '@/lib/recurring-payments-action-rules';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { RpPanel } from '../rp-ui';
import { RecordNo, useExpenseLinks } from './expense-links';
import { dateTime } from './format';

const STATE: Record<ProgressStep['state'], { icon: LucideIcon; label: string; mark: string }> = {
  done: { icon: Check, label: 'Done', mark: 'border-emerald-600 bg-emerald-600 text-white' },
  current: { icon: Clock3, label: 'Now', mark: 'border-primary bg-primary text-primary-foreground' },
  waiting: { icon: Circle, label: 'Not started', mark: 'border-border bg-muted text-muted-foreground' },
  skipped: { icon: Minus, label: 'Skipped', mark: 'border-border bg-muted text-muted-foreground' },
  stopped: { icon: X, label: 'Rejected', mark: 'border-rose-600 bg-rose-600 text-white' },
};

/** Side by side while each stop has room for a name; a longer line wraps into rows. */
const ONE_ROW = 7;

function Stop({ name, state, joined, children }: { name: string; state: ProgressStep['state']; /** A line runs on to the next stop. */ joined: boolean; children: ReactNode }) {
  const { icon: Icon, mark } = STATE[state];
  return (
    <li aria-current={state === 'current' ? 'step' : undefined} className="flex min-w-0 gap-2.5 sm:block">
      <div className="flex shrink-0 items-center gap-2">
        <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full border', mark)} aria-hidden="true"><Icon className="h-3.5 w-3.5" /></span>
        {joined && <span className={cn('hidden h-0.5 flex-1 rounded-full lg:block', state === 'done' ? 'bg-emerald-600' : 'bg-border')} aria-hidden="true" />}
      </div>
      <div className="min-w-0 text-xs text-muted-foreground sm:mt-2">
        <p className="text-sm font-semibold leading-snug text-foreground">{name}</p>
        {children}
      </div>
    </li>
  );
}

const Lead = ({ state, children }: { state: ProgressStep['state']; children: ReactNode }) => (
  <p className={cn('mt-0.5', state === 'current' && 'font-medium text-foreground', state === 'stopped' && 'font-medium text-rose-700')}>{children}</p>
);

/** One of the bill's own steps: who did it, when and how long it took; who has it now and until when. */
function BillStep({ step, configured, payment, nameOf, now }: { step: ProgressStep; configured: RecurringWorkflowStep; payment: PaymentObligation; nameOf: (id?: string) => string; now: number }) {
  const isCurrent = step.state === 'current';
  const isLate = isCurrent && step.deadline !== undefined && step.deadline < now;
  const handover = isCurrent ? currentHandoverOf(payment) : null;
  const levels = isCurrent && isApprovalStep(configured) && (payment.approvalLevels?.length || 0) > 1 ? payment.approvalLevels! : [];
  return (
    <>
      <Lead state={step.state}>
        {isCurrent ? `With ${step.holders.map(nameOf).filter(Boolean).join(', ') || 'nobody'}` : step.by.length ? step.by.join(', ') : STATE[step.state].label}
      </Lead>
      {step.at ? <p className="mt-0.5">{step.state === 'stopped' ? 'Rejected ' : ''}{dateTime(step.at)}</p> : null}
      {step.tookMs !== undefined && <p className="mt-0.5">{isCurrent ? `Waiting ${durationText(step.tookMs)}` : `Took ${durationText(step.tookMs)}`}</p>}
      {step.deadline !== undefined && (
        <p className={cn('mt-0.5 flex items-start gap-1', isLate && 'font-medium text-rose-700')}>
          {isLate && <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          <span>{isLate ? 'Was due' : 'Due'} {dateTime(step.deadline)}</span>
        </p>
      )}
      {handover && <p className="mt-0.5" title={handover.reason}>Handed over by {handover.byName}</p>}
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
    </>
  );
}

/** Expenses, Daily Requisition or Paid: the number it has there, where it stands and since when. */
function PaidStop({ stop, payment, links, now }: { stop: JourneyStop; payment: PaymentObligation; links: ReturnType<typeof useExpenseLinks>; now: number }) {
  const link = payment.expense;
  const isReached = stop.state !== 'waiting';
  const vouchers = link?.vouchers ?? [];
  return (
    <>
      <Lead state={stop.state}>{stop.label}</Lead>
      {stop.id === 'expenses' && isReached && link?.requestNo && link.state !== 'to-send' && (
        <>
          <p className="mt-0.5"><RecordNo href={links.request(link.requestNo)}>{link.requestNo}</RecordNo></p>
          {link.raisedByName && <p className="mt-0.5">By {link.raisedByName}</p>}
        </>
      )}
      {stop.id === 'requisition' && isReached && link?.receptionNo && <p className="mt-0.5"><RecordNo href={links.requisition(link.receptionNo)}>{link.receptionNo}</RecordNo></p>}
      {stop.since ? <p className="mt-0.5">{stop.state === 'current' && stop.id === 'requisition' ? 'Since ' : ''}{dateTime(stop.since)}</p> : null}
      {stop.since && stop.state === 'current' ? <p className="mt-0.5">Waiting {durationText(Math.max(0, now - stop.since))}</p> : null}
      {stop.id === 'paid' && (
        <>
          {stop.day && <p className="mt-0.5">{formatDay(stop.day)}</p>}
          {!isReached && Number(link?.paid) > 0 && link?.state === 'sent' && <p className="mt-0.5">{currency(Number(link.paid))} paid, {currency(Number(link.balance) || 0)} to go</p>}
          {link?.state === 'sent' && vouchers.map((voucher) => (
            <p key={voucher.id} className="mt-0.5"><RecordNo href={links.voucher(voucher.bankPaymentId)}>{voucher.voucherNo}</RecordNo></p>
          ))}
          {isReached && link?.manualPaid && <p className="mt-0.5">No voucher</p>}
        </>
      )}
    </>
  );
}

/** The whole way of a payment: each step of its bill here, then Expenses, Daily Requisition and paid. */
export function WorkflowLine({ payment, workflow, nameOf, now }: { payment: PaymentObligation; workflow: RecurringWorkflowStep[]; nameOf: (id?: string) => string; now: number }) {
  const links = useExpenseLinks();
  const steps = workflowProgress(payment, workflow, now);
  const stops = expenseJourney(payment, workflow);
  const total = steps.length + stops.length;
  const isOneRow = total <= ONE_ROW;
  return (
    <RpPanel
      title="Progress"
      info="The bill is worked here. After its last step it goes to Expenses, then Daily Requisition, and Bank Balance pays it; what happens there shows here by itself. How long a step took is counted in calendar time, from the end of the step before it. Deadlines follow the working hours and holidays in Settings."
    >
      <ol
        className={cn('grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-3', isOneRow ? 'lg:grid-cols-[repeat(var(--rp-steps),minmax(0,1fr))]' : 'lg:grid-cols-4')}
        style={{ '--rp-steps': total } as CSSProperties}
      >
        {steps.map((step, index) => (
          <Stop key={step.id} name={step.name} state={step.state} joined={isOneRow}>
            <BillStep step={step} configured={workflow[index]} payment={payment} nameOf={nameOf} now={now} />
          </Stop>
        ))}
        {stops.map((stop, index) => (
          <Stop key={stop.id} name={stop.name} state={stop.state} joined={isOneRow && index < stops.length - 1}>
            <PaidStop stop={stop} payment={payment} links={links} now={now} />
          </Stop>
        ))}
      </ol>
    </RpPanel>
  );
}
