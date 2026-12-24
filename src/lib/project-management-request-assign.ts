/**
 * Gives an approval request that nobody can act on to somebody. Indents, RFQ awards, purchase orders,
 * manufacturing clearances and inspection results all keep where a request stands in the same fields,
 * so one transaction serves them; it refuses when somebody else was first.
 */

import { Timestamp, arrayUnion, doc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import type { ActionLog, WorkflowStep } from "@/lib/types";
import { ASSIGN_ACTION, assignmentWords, type AssignablePerson } from "@/lib/workflow-assign";
import { resolveAssignment } from "@/lib/workflow-assign-desk";

/** Where a request stood on the screen when somebody chose who gets it. */
export interface AssignableRequest {
  id: string;
  status: string;
  /** Absent on an indent that was never submitted; those are not at a stage. */
  currentStepIndex?: number;
  assignees?: readonly string[];
}

export async function assignRequest({
  projectId,
  collection,
  request,
  amount,
  steps,
  choice,
  people,
  actor,
}: {
  projectId: string;
  /** The collection it is in, under the project. */
  collection: string;
  request: AssignableRequest;
  /** What the approver rules go by. */
  amount: number;
  steps: readonly WorkflowStep[];
  choice: { stageId: string; personId: string; reason: string };
  people: readonly AssignablePerson[];
  actor: { id: string; name: string };
}): Promise<{ stageName: string }> {
  const index = steps.findIndex((step) => String(step.id) === choice.stageId);
  const step = steps[index];
  if (!step) throw new Error("That stage is no longer in the workflow. Close this and look again.");
  const { assignees, deadline } = await resolveAssignment(step, choice.personId, { projectId, amount });
  const entry: ActionLog = {
    action: ASSIGN_ACTION,
    comment: assignmentWords({ assignees, people, reason: choice.reason, stageName: step.name }),
    userId: actor.id,
    userName: actor.name,
    timestamp: Timestamp.now(),
    stepName: step.name,
  };

  const place = doc(db, "projects", projectId, collection, request.id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(place);
    if (!snapshot.exists()) throw new Error("This request is no longer there. Close this and look at the list again.");
    const stored = snapshot.data();
    if (
      stored.status !== request.status ||
      stored.currentStepIndex !== request.currentStepIndex ||
      String(stored.assignees ?? []) !== String(request.assignees ?? [])
    ) {
      throw new Error("Somebody has dealt with this request since. Close this and look at the list again.");
    }
    transaction.update(place, {
      currentStepIndex: index,
      // Only the newer requests keep the stage itself beside its place.
      ...("currentStepId" in stored ? { currentStepId: String(step.id) } : {}),
      currentStepName: step.name,
      assignees,
      deadline,
      actionLogs: arrayUnion(entry),
    });
  });
  return { stageName: step.name };
}
