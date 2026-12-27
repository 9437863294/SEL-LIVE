import { addDays, startOfDay } from 'date-fns';
import type { ActionConfig, InsuranceLicence, InsurancePolicy, InsuranceTask, ProjectInsurancePolicy, WorkflowStep } from './types';
import {
  dayKey,
  daysUntil,
  DUE_SOON_DAYS,
  formatDay,
  isPersonalInForce,
  isProjectTracked,
  personalNextDue,
  personalPolicyState,
  policyCoverType,
  projectPolicyState,
  taskCheckId,
  toDate,
} from './insurance.ts';
import { appliedInTime, isLicenceTracked, licenceExpiry, licenceNeedsAction, licenceState } from './insurance-licences.ts';

/**
 * Which workflow tasks the insurance module should have open, and what an action does to one.
 *
 * Pure, because two things raise tasks: My Tasks in the browser, and the daily job on the server,
 * which does it for a company where nobody opened My Tasks that morning. Both must agree on what is
 * due and on the key that stops a task being raised twice.
 */

/** Maturity tasks are raised this many days ahead, and not for maturities older than this. */
const MATURITY_TASK_WINDOW = 30;

export interface TaskCandidate {
  checkId: string;
  policyId: string;
  policyNo: string;
  /** Who or what is insured or licensed, as the task list shows it. */
  insuredPerson: string;
  dueDate: Date;
  taskType: InsuranceTask['taskType'];
  policyKind: NonNullable<InsuranceTask['policyKind']>;
  amount: number;
  projectId: string;
}

export interface InsuranceBooks {
  personal: InsurancePolicy[];
  project: ProjectInsurancePolicy[];
  licences: InsuranceLicence[];
  /** The project behind an insured asset, for steps assigned by project; '' when it has none. */
  projectOfAsset: (assetId: string) => string;
}

/**
 * Every premium or renewal due within 30 days or already overdue, every maturity within 30 days
 * either side of today, and every licence inside its own renewal window.
 */
export function taskCandidates(books: InsuranceBooks, now: Date): TaskCandidate[] {
  const soonLimit = addDays(startOfDay(now), DUE_SOON_DAYS);
  const out: TaskCandidate[] = [];

  for (const p of books.personal) {
    if (!isPersonalInForce(p)) continue;
    const base = { policyId: p.id, policyNo: p.policy_no, insuredPerson: p.insured_person, policyKind: 'personal' as const, projectId: '' };
    const due = personalNextDue(p);
    if (due && personalPolicyState(p, now) !== 'matured' && startOfDay(due) <= soonLimit) {
      out.push({ ...base, checkId: taskCheckId(p.id, due), dueDate: due, taskType: 'Premium Due', amount: p.premium || 0 });
    }
    // Renewable cover (health, fire) is renewed, never matured: its renewal premium is the task above.
    if (policyCoverType(p) === 'renewal') continue;
    const maturity = toDate(p.date_of_maturity);
    if (maturity && Math.abs(daysUntil(maturity, now)) <= MATURITY_TASK_WINDOW) {
      out.push({ ...base, checkId: taskCheckId(p.id, maturity, 'maturity'), dueDate: maturity, taskType: 'Maturity Due', amount: p.sum_insured || 0 });
    }
  }

  for (const p of books.project) {
    // A policy somebody marked Expired by hand is on Renewals Due, but raises no new task.
    if (p.status && p.status !== 'Active') continue;
    const state = projectPolicyState(p, now);
    const end = toDate(p.insured_until);
    if (!end || (state !== 'expiring' && state !== 'expired')) continue;
    out.push({
      checkId: taskCheckId(p.id, end), policyId: p.id, policyNo: p.policy_no, insuredPerson: p.assetName,
      dueDate: end, taskType: 'Premium Due', policyKind: 'project', amount: p.premium || 0, projectId: books.projectOfAsset(p.assetId),
    });
  }

  for (const l of books.licences) {
    const until = licenceExpiry(l);
    if (!until || !licenceNeedsAction(licenceState(l, now))) continue;
    out.push({
      checkId: taskCheckId(l.id, until, 'licence'), policyId: l.id, policyNo: l.licence_no,
      insuredPerson: [l.licence_type, l.scope_name].filter(Boolean).join(' · '),
      dueDate: until, taskType: 'Licence Renewal', policyKind: 'licence', amount: l.licence_fee || 0,
      projectId: l.scope_type === 'Project' ? l.scope_id || '' : '',
    });
  }
  return out;
}

/** The records tasks point at. A book that was not read is left out, and its tasks are left alone. */
export interface TaskRecords {
  personal?: Map<string, InsurancePolicy>;
  project?: Map<string, ProjectInsurancePolicy>;
  licence?: Map<string, InsuranceLicence>;
}

/**
 * Why an open task has nothing left to do, or null while it still has. A policy that is deleted,
 * closed or moved to another date used to leave its task in somebody's list for good.
 */
export function staleTaskReason(task: Pick<InsuranceTask, 'policyId' | 'policyKind' | 'taskType' | 'dueDate'>, records: TaskRecords): string | null {
  const due = toDate(task.dueDate);
  if (!due) return null;
  // Tasks raised before policyKind was stored were all personal.
  const kind = task.policyKind ?? 'personal';
  const moved = (current: Date | null, gone: string, now: (date: string) => string) =>
    !current ? gone : dayKey(current) === dayKey(due) ? null : now(formatDay(current));

  if (kind === 'personal') {
    if (!records.personal) return null;
    const p = records.personal.get(task.policyId);
    if (!p) return 'The policy was deleted.';
    if (!isPersonalInForce(p)) return `The policy is ${(p.status || 'closed').toLowerCase()}.`;
    if (task.taskType === 'Maturity Due') {
      const maturity = policyCoverType(p) === 'renewal' ? null : toDate(p.date_of_maturity);
      return moved(maturity, 'The policy has no maturity date any more.', (d) => `The policy now matures on ${d}.`);
    }
    return moved(personalNextDue(p), 'No premium is due on the policy any more.', (d) => `The next premium is now due on ${d}.`);
  }
  if (kind === 'project') {
    if (!records.project) return null;
    const p = records.project.get(task.policyId);
    if (!p) return 'The policy was deleted.';
    if (!isProjectTracked(p)) return p.status === 'Not Required' ? 'The policy is marked not required.' : 'The policy is closed.';
    return moved(toDate(p.insured_until), 'The policy has no end date any more.', (d) => `Cover now runs to ${d}.`);
  }
  if (!records.licence) return null;
  const l = records.licence.get(task.policyId);
  if (!l) return 'The licence was deleted.';
  if (!isLicenceTracked(l)) return `The licence is ${(l.status || 'closed').toLowerCase()}.`;
  if (appliedInTime(l)) return `The renewal was applied for on ${formatDay(l.application?.applied_on)}.`;
  return moved(licenceExpiry(l), 'The licence does not expire any more.', (d) => `The licence is now valid until ${d}.`);
}

/** The page of the policy or licence a task was raised for. */
export function taskRecordHref(task: Pick<InsuranceTask, 'policyId' | 'policyKind'>): string {
  if (task.policyKind === 'project') return `/insurance/project/policy/${task.policyId}`;
  if (task.policyKind === 'licence') return `/insurance/licences/${task.policyId}`;
  return `/insurance/personal/${task.policyId}`;
}

/** What the date and the amount on a task stand for. */
export function taskWords(task: Pick<InsuranceTask, 'taskType'>): { date: string; amount: string } {
  if (task.taskType === 'Maturity Due') return { date: 'Matures', amount: 'Sum Assured' };
  if (task.taskType === 'Licence Renewal') return { date: 'Expires', amount: 'Licence Fee' };
  return { date: 'Due', amount: 'Premium' };
}

// ─── what an action does ──────────────────────────────────────────────────────

export const actionName = (action: string | ActionConfig): string => (typeof action === 'string' ? action : action.name);

/**
 * Actions that finish a step. The workflow settings offered "Verify" and "Complete", but only
 * "Approve" and "Verified" moved a task on, so a step built from the other two could never end.
 */
export const FINISHING_ACTIONS: readonly string[] = ['Approve', 'Verify', 'Verified', 'Complete', 'Update Approved Amount'];
export const CORRECTION_ACTION = 'Needs Correction';
/** What the workflow settings offer for each step. */
export const STEP_ACTIONS: readonly string[] = ['Approve', 'Verify', 'Complete', 'Reject', CORRECTION_ACTION];

export type TaskMove =
  /** The step is done; the task goes to `step`. */
  | { to: 'next'; step: WorkflowStep }
  /** The last step is done. */
  | { to: 'done' }
  | { to: 'rejected' }
  /** Sent back to the step before; the first step has none, so it is that step's own to correct. */
  | { to: 'back'; step: WorkflowStep }
  /** Noted in the history; the task stays where it is. */
  | { to: 'stay' };

export function taskMove(steps: WorkflowStep[], currentStepId: string | null, action: string): TaskMove | null {
  const at = steps.findIndex((s) => s.id === currentStepId);
  if (at < 0) return null;
  if (action === 'Reject') return { to: 'rejected' };
  if (action === CORRECTION_ACTION) return { to: 'back', step: steps[Math.max(0, at - 1)] };
  if (!FINISHING_ACTIONS.includes(action)) return { to: 'stay' };
  const next = steps[at + 1];
  return next ? { to: 'next', step: next } : { to: 'done' };
}

/** What stops a workflow from running, step by step. An empty list means it can be saved. */
export function workflowProblems(steps: WorkflowStep[]): string[] {
  if (steps.length === 0) return ['Add at least one step.'];
  return steps.flatMap((step, i) => {
    const label = `Step ${i + 1} (${step.name.trim() || 'no name'})`;
    const problems: string[] = [];
    if (!step.name.trim()) problems.push(`Step ${i + 1} needs a name.`);
    if (!step.actions.some((a) => FINISHING_ACTIONS.includes(actionName(a)))) {
      problems.push(`${label} needs Approve, Verify or Complete, or no task can get past it.`);
    }
    const assigned = step.assignedTo as unknown;
    const someone = Array.isArray(assigned)
      ? assigned.some((a) => (typeof a === 'string' ? a : (a as { userId?: string })?.userId))
      : Object.values((assigned ?? {}) as Record<string, { primary?: string; alternative?: string }>).some((a) => a?.primary || a?.alternative);
    if (!someone) problems.push(`${label} is not assigned to anybody.`);
    return problems;
  });
}
