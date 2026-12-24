/**
 * Gives an MVAC certificate that nobody can move on to somebody: one transaction with a line in the
 * history, refused when somebody else was first. What was accepted, and the certificate's own status,
 * are the register's business and stay as they are.
 */

import { Timestamp, arrayUnion, doc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { mvacPlace, type MvacDocLike } from "@/lib/project-management-mvac-dashboard";
import { supplyStage } from "@/lib/project-management-supply-ledger";
import type { SupplyRegisterRecord } from "@/lib/project-management-supply-register";
import { toNumber } from "@/lib/quantity-format";
import type { ActionLog, WorkflowStep } from "@/lib/types";
import {
  ASSIGN_ACTION,
  assignmentWords,
  hasNobodyToAct,
  type AssignablePerson,
} from "@/lib/workflow-assign";
import { resolveAssignment } from "@/lib/workflow-assign-desk";

const runOf = (record: SupplyRegisterRecord): MvacDocLike => record.doc as unknown as MvacDocLike;

/** Waiting at a stage with nobody to act, or at a stage that is gone; "" when it is neither. */
export function mvacTrouble(
  record: SupplyRegisterRecord,
  steps: readonly WorkflowStep[],
  people: readonly AssignablePerson[],
): "unowned" | "stranded" | "" {
  const place = mvacPlace(runOf(record), steps);
  if (place.kind === "stranded") return "stranded";
  return place.kind === "stage" && hasNobodyToAct(runOf(record).assignees, people) ? "unowned" : "";
}

export async function assignMvac({
  projectId,
  record,
  steps,
  choice,
  people,
  actor,
}: {
  projectId: string;
  /** As it was on the screen when somebody chose who gets it. */
  record: SupplyRegisterRecord;
  steps: readonly WorkflowStep[];
  choice: { stageId: string; personId: string; reason: string };
  people: readonly AssignablePerson[];
  actor: { id: string; name: string };
}): Promise<{ stageName: string }> {
  const step = steps.find((candidate) => String(candidate.id) === choice.stageId);
  if (!step) throw new Error("That stage is no longer in the workflow. Close this and look again.");
  const desk = await resolveAssignment(step, choice.personId, {
    projectId,
    // As a decision at a stage counts it: a certificate carries no money.
    amount: record.items.reduce((sum, item) => sum + toNumber(item.presentedQty), 0),
  });
  const seen = runOf(record);
  const certificateRef = doc(db, "projects", projectId, supplyStage("mvac").headerCollection, record.id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(certificateRef);
    if (!snapshot.exists()) throw new Error("This certificate is no longer there.");
    const live = { id: record.id, ...snapshot.data() } as MvacDocLike;
    const place = mvacPlace(live, steps);
    if (
      (place.kind !== "stage" && place.kind !== "stranded") ||
      String(live.workflowStepId ?? "") !== String(seen.workflowStepId ?? "") ||
      String(live.assignees ?? []) !== String(seen.assignees ?? [])
    ) {
      throw new Error("Somebody has dealt with this certificate since. Close this and look at the list again.");
    }
    const log: ActionLog = {
      action: ASSIGN_ACTION,
      comment: assignmentWords({
        assignees: desk.assignees,
        people,
        reason: choice.reason,
        leftStage: place.kind === "stranded" ? place.stage : undefined,
        stageName: step.name,
      }),
      userId: actor.id,
      userName: actor.name,
      timestamp: Timestamp.now(),
      stepName: step.name,
    };
    transaction.update(certificateRef, {
      workflowStepId: step.id,
      workflowStage: step.name,
      workflowStatus: "In Progress",
      assignees: desk.assignees,
      deadline: desk.deadline,
      history: arrayUnion(log),
    });
  });
  return { stageName: step.name };
}
