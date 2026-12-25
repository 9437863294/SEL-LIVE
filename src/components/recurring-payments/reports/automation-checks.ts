import type { PaymentObligation, RecurringPaymentMaster, RecurringPaymentSettings, RecurringWorkflowStep } from '@/lib/recurring-payments';
import { addDaysTo, cyclesPerYear, formatDay } from '../../../lib/recurring-payments-analytics.ts';
import { isOpenObligation } from '../../../lib/recurring-payments-obligation.ts';
import {
  buildRecurringCycle,
  buildRecurringCycleSchedule,
  parseRunTime,
  zonedClock,
  type RecurrenceOptions,
} from '../../../lib/recurring-payments-schedule.ts';
import { resolveEntryAssignees } from '../../../lib/recurring-payments-workflow.ts';
import { sendStateOf } from '../expenses/expense-rows.ts';
import { placeOf } from '../register/expense-place.ts';
import { millisOf } from './workflow-visits.ts';

/**
 * What the Automation Health report checks: whether the daily run happened, which billing cycles
 * should have a payment and have none, which payments nobody will be asked to work on, and which
 * approved bills have not gone to Expenses. Pure:
 * each check follows the rule the run itself applies (`api/recurring-payments/generate`), so the
 * report cannot call something broken that the next run would do anyway.
 */

export interface AutomationLog {
  id: string;
  organizationId?: string;
  jobName?: string;
  startedAt?: unknown;
  completedAt?: unknown;
  createdAt?: unknown;
  status?: string;
  recordsProcessed?: number;
  failureCount?: number;
  errorDetails?: string;
  result?: {
    generated?: number;
    skipped?: number;
    automationDisabled?: number;
    workflowTriggered?: number;
    assigneeMissing?: number;
    remindersQueued?: number;
    checked?: number;
    failed?: number;
  };
}

export const runStartedAt = (log: AutomationLog) => millisOf(log.startedAt) || millisOf(log.createdAt);
/** The scheduler's own runs, as opposed to somebody pressing "Run automation now". */
export const isScheduledRun = (log: AutomationLog) => !/manual/i.test(log.jobName || '');

/** Records a run could not process. Runs with no `failed` count only have one total, which includes missing owners. */
export const failedIn = (log: AutomationLog) =>
  Number(log.result?.failed ?? Math.max(0, Number(log.failureCount || 0) - Number(log.result?.assigneeMissing || 0)));

type Schedule = RecurringPaymentSettings['automation'];

/** The date of the latest scheduled run that should have happened by now; `null` when there is none. */
export function latestDueRun(schedule: Schedule, now: Date): string | null {
  if (!schedule.enabled || !schedule.runDays?.length) return null;
  const clock = zonedClock(now, schedule.timezone);
  const runAt = parseRunTime(schedule.runTime) ?? 360;
  for (let back = 0; back < 8; back += 1) {
    if (!schedule.runDays.includes((clock.weekday - back + 7) % 7)) continue;
    // The scheduler calls every 15 minutes; half an hour covers a late call and the run itself.
    if (back === 0 && clock.minutes < runAt + 30) continue;
    return addDaysTo(clock.date, -back);
  }
  return null;
}

export interface MissingCycle {
  id: string;
  master: RecurringPaymentMaster;
  cycleLabel: string;
  dueDate: string;
  /** The day the payment should have been raised. */
  generationDate: string;
  why: string;
  /** False when the next run will raise it by itself. */
  needsAction: boolean;
  fixLabel: string;
  fixHref: string;
}

/** How many cycles back the daily run looks (`pendingRecurringCycles`' `lookbehind`). */
const RUN_LOOKS_BACK = 3;
const MASTER = '/recurring-payments/masters';

/** Cycles of active masters from the past year whose payment should exist by now and does not. */
export function missingCycles(
  masters: RecurringPaymentMaster[],
  /** Every obligation, deleted ones included: a withdrawn cycle has been dealt with. */
  all: PaymentObligation[],
  context: { schedule: Schedule; lastRun: AutomationLog | undefined; now: Date } & RecurrenceOptions,
): MissingCycle[] {
  const { schedule, lastRun, now, isWorkingDay } = context;
  const today = zonedClock(now, schedule.timezone).date;
  const [year, month, day] = today.split('-').map(Number);
  const asOf = new Date(year, month - 1, day);
  const raised = new Set<string>();
  for (const payment of all) {
    if (!payment.masterId || !payment.cycleKey) continue;
    // Stored as `<organization>_<master>_<cycle>`; the cycle's own key is what follows the master.
    const at = payment.cycleKey.lastIndexOf(`${payment.masterId}_`);
    raised.add(`${payment.masterId}|${at >= 0 ? payment.cycleKey.slice(at + payment.masterId.length + 1) : payment.cycleKey}`);
  }
  const lastRunDate = lastRun ? zonedClock(new Date(runStartedAt(lastRun)), schedule.timezone).date : '';
  const missing: MissingCycle[] = [];

  for (const master of masters) {
    if (master.deleted || master.status !== 'Active') continue;
    if (!master.startDate) {
      missing.push({
        id: `${master.id}_start`, master, cycleLabel: '—', dueDate: '', generationDate: '', needsAction: true,
        why: 'The master has no start date, so no cycle can be worked out', fixLabel: 'Edit', fixHref: `${MASTER}/${master.id}/edit`,
      });
      continue;
    }
    const from = new Date(asOf);
    from.setDate(from.getDate() - 370);
    const cycles = buildRecurringCycleSchedule(master, { isWorkingDay, from, count: Math.ceil(cyclesPerYear(master) * 1.02) + 6 });
    const current = buildRecurringCycle(master, asOf, { isWorkingDay });
    const ended = Boolean(master.endDate && master.endDate < today);
    let anyRaised = false;

    for (const cycle of cycles) {
      if (cycle.generationDate > today) break;
      if (raised.has(`${master.id}|${cycle.key}`)) {
        anyRaised = true;
        continue;
      }
      const withinReach = Boolean(current) && cycle.index >= current!.index - RUN_LOOKS_BACK;
      // Cycles from before a master's first payment here are its history, not a fault. The run does
      // go back a few, so those still count; so does a gap left between payments that were raised.
      if (!withinReach && !anyRaised) continue;

      const problem = whyMissing({ master, schedule, lastRun, lastRunDate, ended, withinReach, generationDate: cycle.generationDate });
      missing.push({ id: `${master.id}_${cycle.key}`, master, cycleLabel: cycle.label, dueDate: cycle.dueDate, generationDate: cycle.generationDate, ...problem });
    }
  }
  return missing.sort((a, b) => Number(b.needsAction) - Number(a.needsAction) || a.dueDate.localeCompare(b.dueDate) || a.master.title.localeCompare(b.master.title));
}

function whyMissing(input: {
  master: RecurringPaymentMaster;
  schedule: Schedule;
  lastRun: AutomationLog | undefined;
  lastRunDate: string;
  ended: boolean;
  withinReach: boolean;
  generationDate: string;
}): Pick<MissingCycle, 'why' | 'needsAction' | 'fixLabel' | 'fixHref'> {
  const { master, schedule, lastRun, lastRunDate, ended, withinReach, generationDate } = input;
  const open = { needsAction: true, fixLabel: 'Open', fixHref: `${MASTER}/${master.id}` };
  if (ended) return { ...open, why: `The master ended on ${formatDay(master.endDate)}, so the run no longer looks at it` };
  if (!withinReach) return { ...open, why: 'Too far back for the daily run, which looks three cycles behind' };
  if (master.autoGenerationEnabled === false) return { ...open, why: 'Automatic raising is off for this master' };
  if (!schedule.enabled) return { needsAction: true, fixLabel: 'Settings', fixHref: '/recurring-payments/settings/automation', why: 'Automation is switched off' };
  const failure = (lastRun?.errorDetails || '').split('\n').find((line) => line.includes(master.id));
  if (failure) return { ...open, why: `The last run failed on it: ${failure.slice(failure.indexOf(':') + 1).trim() || 'no reason recorded'}` };
  if (!lastRunDate || lastRunDate < generationDate) return { ...open, needsAction: false, why: 'The next run will raise it' };
  // A run since then passed it by. The usual cause is a master activated or changed after that run.
  if (lastRun && millisOf(master.updatedAt) > runStartedAt(lastRun)) return { ...open, needsAction: false, why: 'The master changed after the last run; the next run will raise it' };
  return { ...open, why: 'The last run did not raise it and gave no reason' };
}

export interface StuckPayment {
  payment: PaymentObligation;
  why: string;
  needsAction: boolean;
  /** What puts it right: give it an owner, give the step a person, send it, or open something. */
  fix: 'owner' | 'step' | 'send' | 'link';
  fixLabel: string;
  fixHref: string;
}

/**
 * Open payments nobody is being asked to work on, or whose E-Approval copy has stopped following
 * them. Pass payments with their stored status: a draft past its date reads as Overdue otherwise.
 */
export function stuckPayments(payments: PaymentObligation[], steps: RecurringWorkflowStep[], schedule: Schedule): StuckPayment[] {
  const stuck: StuckPayment[] = [];
  const first = steps[0];
  for (const payment of payments) {
    // Past its bill's steps it is not for anybody here to work: `unsentBills` has the ones held up.
    if (placeOf(payment, steps) !== 'bill') continue;
    const page = `/recurring-payments/payments/${payment.id}`;
    const link = { payment, needsAction: true, fix: 'link' as const, fixLabel: 'Open', fixHref: page };

    if (payment.currentStepId) {
      if (payment.workflowStatus !== 'In Progress') continue;
      if (!payment.assignees?.length) {
        stuck.push({ ...link, fix: 'step', fixLabel: 'Assign', why: `Nobody holds it at ${payment.stage || 'its step'}` });
      } else if (payment.eApproval?.lastError && !payment.eApproval.detachedAt) {
        stuck.push({ ...link, why: `E-Approval could not be updated: ${payment.eApproval.lastError}` });
      }
      continue;
    }

    // Before the workflow. A draft is waiting for its author, not for automation.
    if (!isOpenObligation(payment) || payment.status === 'Draft') continue;
    if (!payment.dueDate) stuck.push({ ...link, fixLabel: 'Edit', fixHref: `${page}/edit`, why: 'It has no due date' });
    else if (first && !resolveEntryAssignees(first, payment).length) {
      stuck.push({ ...link, fix: 'owner', fixLabel: 'Set owner', why: `It has no owner, and nobody is set for ${first.name}` });
    } else if (!schedule.enabled) {
      stuck.push({ ...link, fixLabel: 'Settings', fixHref: '/recurring-payments/settings/automation', why: 'Automation is switched off, so it is not sent to its first step' });
    } else stuck.push({ ...link, needsAction: false, why: `The next run sends it to ${first?.name || 'its first step'}` });
  }
  return stuck.sort(byUrgency);
}

const byUrgency = (a: StuckPayment, b: StuckPayment) =>
  Number(b.needsAction) - Number(a.needsAction) || (a.payment.dueDate || '').localeCompare(b.payment.dueDate || '');

/**
 * Bills whose own steps are done and that no live request carries, with the reason. Pass payments with
 * their stored status. One that goes by itself at the next check is listed and is not a problem.
 */
export function unsentBills(payments: PaymentObligation[], steps: RecurringWorkflowStep[], autoSend: boolean): StuckPayment[] {
  return payments
    .flatMap((payment): StuckPayment[] => {
      const place = placeOf(payment, steps);
      if (payment.deleted || (place !== 'to-send' && place !== 'cancelled')) return [];
      const { state, note } = sendStateOf(payment, steps, autoSend);
      return [{
        payment, why: note.replace(/\.$/, ''), needsAction: place === 'cancelled' || state !== 'ready' || !autoSend,
        fix: 'send', fixLabel: place === 'cancelled' ? 'Send again' : 'Send', fixHref: `/recurring-payments/payments/${payment.id}`,
      }];
    })
    .sort(byUrgency);
}
