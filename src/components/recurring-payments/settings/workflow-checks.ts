import type { RecurringAmountAssignee, RecurringWorkflowStep } from '@/lib/recurring-payments';

/** What stops a workflow from being saved, and what is worth a second look. Pure and unit-tested. */

/** Actions that finish a step and hand the payment on. The routing's own list, minus the side action. */
const FORWARD = ['Submit Bill', 'Verify', 'Approve', 'Record Payment', 'Close', 'Create Expense Request'];

const ceilingOf = (range: RecurringAmountAssignee) => (range.maxAmount == null ? Number.POSITIVE_INFINITY : Number(range.maxAmount));

/** Every range needs a person and a minimum no greater than its maximum. Ranges may share an endpoint but not overlap. */
export function amountRangeProblem(ranges: readonly RecurringAmountAssignee[]): string | null {
  for (const range of ranges) {
    if (!range.userId) return 'every amount range needs a person';
    if (Number(range.minAmount || 0) < 0) return 'amounts cannot be negative';
    if (Number(range.minAmount || 0) > ceilingOf(range)) return 'a range has its minimum above its maximum';
  }
  for (let i = 0; i < ranges.length; i++)
    for (let j = i + 1; j < ranges.length; j++) {
      const [a, b] = [ranges[i], ranges[j]];
      if (Number(a.minAmount || 0) < ceilingOf(b) && Number(b.minAmount || 0) < ceilingOf(a)) return 'amount ranges overlap. Each amount should have one person';
    }
  return null;
}

/**
 * Who holds a step whose own setting names nobody: the person set on the recurring master, found by the
 * step's name as `resolveAssignees` finds them. Null when no name matches, so nobody would hold it.
 */
export function masterPersonFor(step: Pick<RecurringWorkflowStep, 'name'>): string | null {
  const name = step.name.toLowerCase();
  if (name.includes('verification')) return 'The verifier on the master';
  if (name.includes('approval')) return 'The approver on the master';
  if (name.includes('processing') || name.includes('receipt') || name.includes('closure')) return 'The accounts person on the master';
  return null;
}

/** Why a step cannot be saved, or null. */
export function stepProblem(step: RecurringWorkflowStep): string | null {
  if (!step.name.trim()) return 'The step needs a name.';
  if (step.assignmentType === 'User-based' && !(step.assignedTo as string[]).some(Boolean)) return 'Choose at least one person for this step.';
  if (step.assignmentType === 'Amount-based') {
    const ranges = step.assignedTo as RecurringAmountAssignee[];
    if (!ranges.some((range) => range.userId)) return 'Add an amount range with a person.';
    const problem = amountRangeProblem(ranges);
    if (problem) return `${problem[0].toUpperCase()}${problem.slice(1)}.`;
  }
  if (!step.actions.length) return 'Choose at least one action.';
  return null;
}

/** Things that can be saved but will probably not do what was meant. */
export function stepWarnings(step: RecurringWorkflowStep, steps: readonly RecurringWorkflowStep[]): string[] {
  const warnings: string[] = [];
  const name = step.name.trim().toLowerCase();
  if (name && steps.some((other) => other.id !== step.id && other.name.trim().toLowerCase() === name))
    warnings.push('Another step has the same name. They cannot be told apart in the menu, the reports or a payment’s history.');
  if (step.actions.length && !step.actions.some((action) => FORWARD.includes(action)))
    warnings.push('None of its actions sends the payment on, so a payment would stay here.');
  if (step.assignmentType === 'Amount-based') {
    const ranges = (step.assignedTo as RecurringAmountAssignee[]).filter((range) => range.userId);
    if (ranges.length && !ranges.some((range) => ceilingOf(range) === Number.POSITIVE_INFINITY))
      warnings.push('No range is open at the top, so nobody holds the step for a larger amount.');
  }
  return warnings;
}
