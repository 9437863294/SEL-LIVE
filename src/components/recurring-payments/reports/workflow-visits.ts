import type { PaymentObligation, RecurringWorkflowStep } from '@/lib/recurring-payments';
import type { Holiday, WorkingHours } from '@/lib/types';
import { recurringDateOnly } from '../../../lib/recurring-payments-schedule.ts';
import { RECURRING_PAST_FORWARD_ACTIONS } from '../../../lib/recurring-payments-workflow.ts';

/**
 * A payment's workflow history read as visits to steps: when it arrived, what was done there, how
 * long that took and whether it was inside the step's allowed hours. Pending Work and Workflow
 * Completion both read it, so "how long has this been here" has one answer.
 *
 * Only real step actions count: moving it on, returning, rejecting or holding it. Anything else in
 * the history ("Created and submitted") says who was involved, not that a step was worked.
 * Reopening is kept outside the history, as `reopenedAt`; it starts a new visit, because the payment
 * has arrived at a step again. Payments recorded and closed by hand, before Expenses took that over,
 * were work done and still read as such.
 */

export const RETURN_ACTION = 'Return for Correction';
export const REJECT_ACTION = 'Reject';
/** Actions that leave the payment where it is, still waiting. */
export const HOLD_ACTIONS = ['On Hold', 'Dispute', 'Payment Failed'];

export type ActionKind = 'done' | 'returned' | 'rejected' | 'held';

export const kindOfAction = (action: string): ActionKind | null =>
  RECURRING_PAST_FORWARD_ACTIONS.includes(action) ? 'done'
    : action === RETURN_ACTION ? 'returned'
      : action === REJECT_ACTION ? 'rejected'
        : HOLD_ACTIONS.includes(action) ? 'held'
          : null;

const REOPENED = 'Reopened';

/** Milliseconds of a Firestore timestamp, a Date or a number; 0 when there is none. */
export function millisOf(value: unknown): number {
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  const stamp = value as { toMillis?: () => number; seconds?: number } | null | undefined;
  if (typeof stamp?.toMillis === 'function') return stamp.toMillis();
  return stamp?.seconds ? stamp.seconds * 1000 : 0;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Working hours between two moments on the company calendar: the counterpart of `addBusinessHours`,
 * which sets the deadlines, so "took 6 hours" and "allowed 8 hours" are the same kind of hour.
 * Plain clock hours when no working hours are set up, as `addBusinessHours` does.
 */
export function workingHoursBetween(from: number, to: number, workingHours: WorkingHours | null, holidays: Holiday[] = []): number {
  if (to <= from) return 0;
  if (!workingHours) return (to - from) / 3_600_000;
  const closed = new Set(holidays.map((holiday) => holiday.date));
  const day = new Date(from);
  day.setHours(0, 0, 0, 0);
  let total = 0;
  for (let guard = 0; day.getTime() < to && guard < 3650; guard += 1) {
    const hours = workingHours[WEEKDAYS[day.getDay()]];
    if (hours?.isWorkDay && !closed.has(recurringDateOnly(day))) {
      const at = (time: string) => {
        const [hour, minute] = time.split(':').map(Number);
        return new Date(day).setHours(hour, minute, 0, 0);
      };
      total += Math.max(0, Math.min(to, at(hours.endTime)) - Math.max(from, at(hours.startTime)));
    }
    day.setDate(day.getDate() + 1);
  }
  return total / 3_600_000;
}

export interface StepAction {
  payment: PaymentObligation;
  stepId: string;
  stepName: string;
  action: string;
  kind: ActionKind;
  userId: string;
  userName: string;
  comment: string;
  at: number;
  /** Working hours since the payment reached this person; `null` when the start is not recorded. */
  hours: number | null;
  /** Inside the step's allowed hours; `null` for a hold, or when it cannot be judged. */
  onTime: boolean | null;
}

export interface StepVisit {
  payment: PaymentObligation;
  stepId: string;
  stepName: string;
  outcome: 'done' | 'returned' | 'rejected';
  leftAt: number;
  hours: number | null;
  onTime: boolean | null;
}

export interface WorkflowWalk {
  actions: StepAction[];
  visits: StepVisit[];
  /** When the payment reached the step it is at now, or left its last one; 0 when not recorded. */
  arrivedAt: number;
}

export function walkWorkflow(
  payment: PaymentObligation,
  steps: RecurringWorkflowStep[],
  calendar: { workingHours: WorkingHours | null; holidays: Holiday[] },
): WorkflowWalk {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const byName = new Map(steps.map((step) => [step.name, step]));
  const reopenedAt = millisOf((payment as { reopenedAt?: unknown }).reopenedAt);
  const history = [
    ...(payment.workflowHistory || []).filter((entry) => kindOfAction(entry.action)).map((entry) => ({ ...entry, at: millisOf(entry.timestamp) })),
    ...(reopenedAt ? [{ action: REOPENED, at: reopenedAt, stepId: '', stepName: '', userId: '', userName: '', comment: '' }] : []),
  ].sort((a, b) => a.at - b.at);
  const actions: StepAction[] = [];
  const visits: StepVisit[] = [];
  let arrivedAt = millisOf(payment.workflowStartedAt);
  // Who has it changes inside a visit when an approval passes to its next level.
  let handedAt = arrivedAt;

  history.forEach((entry, index) => {
    const { at } = entry;
    const kind = kindOfAction(entry.action);
    if (!kind) {
      arrivedAt = at;
      handedAt = at;
      return;
    }
    const step = byId.get(entry.stepId) ?? byName.get(entry.stepName);
    // The name the step has today, so a renamed step is one row, not two.
    const stepName = step?.name || entry.stepName || 'Unknown step';
    const hoursSince = (start: number) => (start && at ? workingHoursBetween(start, at, calendar.workingHours, calendar.holidays) : null);
    const visitHours = hoursSince(arrivedAt);
    // The deadline runs from arrival at the step and does not restart between approval levels.
    const onTime = kind === 'held' || visitHours === null || !step ? null : visitHours <= Math.max(1, Number(step.tat) || 0) + 1e-6;
    actions.push({
      payment, stepId: step?.id ?? entry.stepId, stepName, action: entry.action, kind,
      userId: entry.userId || '', userName: entry.userName || '', comment: entry.comment || '', at,
      hours: hoursSince(handedAt), onTime,
    });
    if (kind === 'held') return;

    // A forward action can leave the payment where it is: an approval with levels still to sign, a
    // part payment. It has moved on only if the next action was at another step, or it is elsewhere now.
    const next = history[index + 1];
    const moved = kind !== 'done' || (next ? next.stepId !== entry.stepId : payment.currentStepId !== entry.stepId);
    handedAt = at;
    if (!moved) return;
    visits.push({ payment, stepId: step?.id ?? entry.stepId, stepName, outcome: kind, leftAt: at, hours: visitHours, onTime });
    arrivedAt = at;
  });

  return { actions, visits, arrivedAt };
}

/** `45 min` · `7 h` · `3 d 4 h`: time on the clock, not working hours. */
export function formatWait(ms: number): string {
  // Rounded once, before splitting into days: rounding the remainder alone printed "1 d 24 h".
  if (ms < 3_600_000) return `${Math.max(0, Math.round(ms / 60_000))} min`;
  const hours = Math.round(ms / 3_600_000);
  if (hours < 24) return `${hours} h`;
  return hours % 24 ? `${Math.floor(hours / 24)} d ${hours % 24} h` : `${hours / 24} d`;
}

export const formatHours = (hours: number | null | undefined): string => (hours === null || hours === undefined ? '—' : `${hours < 10 ? Number(hours.toFixed(1)) : Math.round(hours)} h`);
