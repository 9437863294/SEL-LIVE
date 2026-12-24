"use client";

/**
 * A manufacturing clearance on its way through the approval stages: who is asked first, and what
 * each answer does to it.
 *
 * The last approval, a refusal and a return all go through `decideMcDocument`, the function the
 * register decides with, so the quantity moves the same way whoever decides. An approval at an
 * earlier stage only passes the request on.
 */

import { runTransaction } from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  atStageFields,
  isOnRecord,
  readDecisionWorkflow,
  sentBackFields,
  settledFields,
  trailEntry,
  turnAt,
  type StageResolvers,
} from "@/lib/project-management-decision-requests";
import {
  actRefusal,
  needsReason,
  stageIndexNow,
  stageOutcome,
  versionOf,
  type StageActionName,
  type StageOutcome,
} from "@/lib/project-management-decision-stages";
import { decideClearance, type SavedOutcome } from "@/lib/project-management-mc-records";
import {
  mcRequestRef,
  type McActor,
  type McApprovalOpening,
} from "@/lib/project-management-mc-service";
import {
  DEFAULT_MC_CLEARANCE_STEPS,
  MC_CLEARANCE_WORKFLOW_DOC_ID,
  type McClearanceApproval,
} from "@/lib/project-management-mc-workflow";
import type { WorkflowStep } from "@/lib/types";
import { sameStages } from "@/lib/workflow-editor";

/**
 * The first stage for a clearance about to be submitted, as the workflow is set now; null when the
 * register decides it. One that was sent back goes through the stages again whatever the choice is
 * now, as long as there are any.
 */
export async function openMcApproval({
  wasSentBack,
  mappingId,
  totalAmount,
  resolvers,
}: {
  wasSentBack: boolean;
  mappingId: string;
  /** Quantity at the order's rates, as the approver rules were given it. */
  totalAmount: number;
  resolvers: StageResolvers;
}): Promise<McApprovalOpening | null> {
  const { route, steps } = await readDecisionWorkflow(
    MC_CLEARANCE_WORKFLOW_DOC_ID,
    DEFAULT_MC_CLEARANCE_STEPS,
  );
  if (!steps.length || (route === "register" && !wasSentBack)) return null;
  return { turn: await turnAt(steps, 0, resolvers, "nothing was submitted"), mappingId, totalAmount };
}

/** Applies one stage's answer to the request of a clearance document. */
export async function actOnMcApproval({
  globalProjectId,
  request,
  action,
  comment,
  steps,
  actor,
  resolvers,
}: {
  globalProjectId: string;
  /** As the person acting has it on screen. */
  request: McClearanceApproval;
  action: StageActionName;
  comment: string;
  /** The stages as the person acting has them on screen. */
  steps: readonly WorkflowStep[];
  actor: McActor;
  resolvers: StageResolvers;
}): Promise<SavedOutcome & { outcome: StageOutcome }> {
  if (needsReason(action) && !comment.trim()) {
    throw new Error("Give the reason, so that whoever raised the clearance knows what to do.");
  }
  const live = await readDecisionWorkflow(MC_CLEARANCE_WORKFLOW_DOC_ID, DEFAULT_MC_CLEARANCE_STEPS);
  if (!sameStages(live.steps, steps)) {
    throw new Error("The approval stages were changed a moment ago. Look at the stage as it is now, then try again.");
  }
  const stage = steps[stageIndexNow(request, steps)];
  if (!stage) throw new Error("This is not waiting at a stage. The register shows how it stands.");

  const outcome = stageOutcome(action, request, steps);
  const seen = versionOf(request);
  const entry = trailEntry(action, actor, request.currentStepName || stage.name, comment);

  if (outcome.kind === "next") {
    const turn = await turnAt(steps, outcome.index, resolvers, "it stays at this stage");
    const requestRef = mcRequestRef(globalProjectId, request.id);
    await runTransaction(db, async (transaction) => {
      const now = (await transaction.get(requestRef)).data() as McClearanceApproval | undefined;
      if (isOnRecord(now, entry)) return;
      const refusal = actRefusal(now, seen, actor.id);
      if (refusal) throw new Error(refusal);
      transaction.update(requestRef, atStageFields("In Progress", turn, entry));
    });
    return { outcome, itemsPending: false };
  }

  const decision = ({ approved: "Approved", rejected: "Rejected", sentBack: "Draft" } as const)[outcome.kind];
  const saved = await decideClearance({
    globalProjectId,
    mcId: request.id,
    decision,
    remarks: comment,
    actor,
    stage: {
      seen,
      entry,
      update:
        decision === "Draft"
          ? sentBackFields(request.requestedBy, entry)
          : settledFields(decision, entry),
    },
  });
  return { outcome, ...saved };
}
