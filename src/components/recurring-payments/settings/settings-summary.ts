import type { ApprovalRule, RecurringPaymentSettings, RecurringWorkflowStep } from '@/lib/recurring-payments';

/** Each settings page's present state in a few words, for the settings hub. Pure. */

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-IN')} ${count === 1 ? one : many}`;

/** `1`, `1 and 3`, `1, 3 and 7`. */
export function listInWords(items: ReadonlyArray<string | number>): string {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** `every day`, `Mon, Tue and Sat`. */
export const runDaysInWords = (days: readonly number[]) =>
  days.length === 7 ? 'every day' : days.length ? listInWords([...days].sort((a, b) => a - b).map((day) => DAY_NAMES[day])) : 'on no day';

export function automationState(automation: RecurringPaymentSettings['automation']): string {
  if (!automation.enabled) return 'Off';
  if (!automation.runDays.length) return 'On, but no run day is chosen';
  return automation.runDays.length === 7 ? `Runs daily at ${automation.runTime}` : `Runs ${runDaysInWords(automation.runDays)} at ${automation.runTime}`;
}

/** The two channels that exist are delivered together, so either one stored as on means both. */
export const remindersOn = (notifications: RecurringPaymentSettings['notifications']) => notifications.inApp || notifications.push;

export function notificationState(notifications: RecurringPaymentSettings['notifications']): string {
  if (!remindersOn(notifications)) return 'Reminders off';
  const before = notifications.daysBefore.filter((day) => day > 0).sort((a, b) => b - a);
  const parts = [
    before.length ? `${listInWords(before)} ${before.length === 1 && before[0] === 1 ? 'day' : 'days'} before` : '',
    notifications.daysBefore.includes(0) ? 'on the due date' : '',
    notifications.dailyOverdueEscalation ? 'daily when late' : '',
  ].filter(Boolean);
  return parts.length ? `Reminds ${listInWords(parts)}` : 'On, but no day is chosen';
}

export const controlsState = (controls: RecurringPaymentSettings['controls']) =>
  `Reopening ${controls.allowAuthorizedReopen ? 'allowed' : 'off'}, warns at ${controls.varianceWarningPercent}% variance`;

/** `incomplete` is how many active masters could not be sent; null while that is not known. */
export const expenseState = (expense: RecurringPaymentSettings['expense'], incomplete: number | null) =>
  `${expense.autoSend ? 'On' : 'Sent by hand'}${incomplete ? `, ${plural(incomplete, 'master')} incomplete` : ''}`;

export const eApprovalState = (link: RecurringPaymentSettings['eApproval']) =>
  !link.enabled ? 'Off' : link.scope === 'All' ? 'On, every step' : 'On, decision steps only';

export function approvalRulesState(rules: readonly ApprovalRule[]): string {
  const active = rules.filter((rule) => rule.active).length;
  if (!active) return rules.length ? 'No rule is switched on' : 'No rules yet';
  return plural(active, 'active rule');
}

/** Steps whose own setting names nobody. A payment-owner step takes its person from the payment. */
export const stepHasNobody = (step: RecurringWorkflowStep) =>
  step.assignmentType === 'User-based'
    ? !(step.assignedTo as string[]).some(Boolean)
    : step.assignmentType === 'Amount-based' && !(step.assignedTo as Array<{ userId?: string }>).some((range) => range.userId);

export function workflowState(steps: readonly RecurringWorkflowStep[]): string {
  const open = steps.filter(stepHasNobody).length;
  return `${plural(steps.length, 'step')}${open ? `, ${open} with nobody chosen` : ''}`;
}
