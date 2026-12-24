import type { WorkflowStep } from "@/lib/types";
import { calculateDeadline, getAssigneeForStep } from "@/lib/workflow-utils";

/**
 * Who has a record at a stage from now on, and until when: the person chosen for it, or the people
 * the workflow sets for that stage. Call it before the transaction that writes them: it reads other
 * documents, which a transaction may not do once it has begun.
 */
export async function resolveAssignment(
  step: WorkflowStep,
  /** Empty for the people the workflow sets for the stage. */
  personId: string,
  record: { projectId: string; departmentId?: string; amount?: number },
): Promise<{ assignees: string[]; deadline: Date | null }> {
  const assignees = personId
    ? [personId]
    : await getAssigneeForStep(step, { departmentId: "", amount: 0, ...record });
  if (!assignees.length) {
    throw new Error(
      `Nobody is set for ${step.name}. Choose a person here, or set the stage's people in Settings, under Approval workflow.`,
    );
  }
  let deadline: Date | null = null;
  try {
    deadline = await calculateDeadline(new Date(), step.tat);
  } catch {
    // Working hours are not set up on this installation: it simply carries no time limit.
  }
  return { assignees, deadline };
}
