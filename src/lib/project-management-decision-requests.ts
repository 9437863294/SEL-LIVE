/**
 * Reading and writing the approval requests of manufacturing clearances and inspection results, for
 * the parts both share: the stages and the choice as they are now, who a stage asks, and what an
 * action leaves behind. The rules are in `project-management-decision-stages.ts`.
 */

import {
  Timestamp,
  arrayUnion,
  doc,
  getDocFromServer,
  runTransaction,
  serverTimestamp,
  type DocumentReference,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  CORRECTION_STAGE,
  isRequestOpen,
  readDecisionRoute,
  routeInForce,
  type DecisionRequest,
  type DecisionRoute,
} from "@/lib/project-management-decision-stages";
import { stampMillis } from "@/lib/project-management-mc-register";
import type { ActionLog, WorkflowStep } from "@/lib/types";
import { readStages, toStoredStages } from "@/lib/workflow-editor";

export interface DecisionActor {
  id: string;
  name: string;
}

/* ── The workflow ───────────────────────────────────────────────────────────────────────────── */

export interface DecisionWorkflow {
  /** The way that holds now: the register, or stages that exist. */
  route: DecisionRoute;
  steps: WorkflowStep[];
}

export const decisionWorkflowRef = (workflowDocId: string): DocumentReference => doc(db, "workflows", workflowDocId);

export function decisionWorkflowFrom(
  stored: Record<string, unknown> | undefined,
  defaults: readonly WorkflowStep[],
): DecisionWorkflow {
  const steps = readStages(stored, defaults).filter((step) => String(step.name).trim());
  return { route: routeInForce(readDecisionRoute(stored), steps.length), steps };
}

/** The choice as it was made, whether or not there are stages to go through, for its own page. */
export async function readDecisionChoice(
  workflowDocId: string,
  defaults: readonly WorkflowStep[],
): Promise<DecisionWorkflow> {
  const stored = (await getDocFromServer(decisionWorkflowRef(workflowDocId))).data();
  return { route: readDecisionRoute(stored), steps: decisionWorkflowFrom(stored, defaults).steps };
}

/**
 * Stores the choice beside the stages. A workflow that was never saved gets its standard stages with
 * it: a document without any would read as having none.
 */
export async function saveDecisionRoute(
  workflowDocId: string,
  defaults: readonly WorkflowStep[],
  route: DecisionRoute,
  actor: DecisionActor,
): Promise<void> {
  const place = decisionWorkflowRef(workflowDocId);
  await runTransaction(db, async (transaction) => {
    const stored = await transaction.get(place);
    transaction.set(
      place,
      {
        ...(stored.exists() ? {} : { steps: toStoredStages(defaults) }),
        decidedThrough: route,
        decidedThroughAt: serverTimestamp(),
        decidedThroughBy: actor.id,
        decidedThroughByName: actor.name,
      },
      { merge: true },
    );
  });
}

/** The stages and the choice as the server has them now. */
export const readDecisionWorkflow = async (
  workflowDocId: string,
  defaults: readonly WorkflowStep[],
): Promise<DecisionWorkflow> =>
  decisionWorkflowFrom((await getDocFromServer(decisionWorkflowRef(workflowDocId))).data(), defaults);

/* ── Asking somebody ────────────────────────────────────────────────────────────────────────── */

/** Who a stage goes to, and by when: `approvalResolvers` for the project and the value. */
export interface StageResolvers {
  resolveAssignees: (step: WorkflowStep) => Promise<string[]>;
  resolveDeadline: (step: WorkflowStep) => Promise<Date | null>;
}

export interface StageTurn {
  currentStepIndex: number;
  currentStepId: string;
  currentStepName: string;
  assignees: string[];
  deadline: Date | null;
}

/**
 * The people to ask at a stage. Fails, naming the stage, when there is nobody: a record sent there
 * would wait for good. `instead` completes "…, so": "it was not submitted".
 */
export async function turnAt(
  steps: readonly WorkflowStep[],
  index: number,
  { resolveAssignees, resolveDeadline }: StageResolvers,
  instead: string,
): Promise<StageTurn> {
  const step = steps[index];
  const assignees = [...new Set(await resolveAssignees(step))];
  if (!assignees.length) {
    throw new Error(
      `Nobody is set to act on it at “${step.name}”, so ${instead}. Ask an administrator to name somebody for that stage, in the Settings of this module under Approval workflow.`,
    );
  }
  return {
    currentStepIndex: index,
    currentStepId: String(step.id),
    currentStepName: step.name,
    assignees,
    deadline: await resolveDeadline(step),
  };
}

/* ── What an action leaves behind ───────────────────────────────────────────────────────────── */

/** One entry of a request's trail. `stepName` "Draft" for what is done by the person who sends it. */
export const trailEntry = (
  action: string,
  actor: DecisionActor,
  stepName: string,
  comment = "",
): ActionLog => ({
  action,
  comment: comment.trim(),
  userId: actor.id,
  userName: actor.name,
  timestamp: Timestamp.now(),
  stepName,
});

/**
 * The action is on record already: a first try was saved and only its answer was lost on the way, and
 * the SDK has started the transaction again.
 */
export const isOnRecord = (request: DecisionRequest | undefined, entry: ActionLog): boolean =>
  (request?.actionLogs ?? []).some(
    (log) =>
      log.userId === entry.userId &&
      log.action === entry.action &&
      stampMillis(log.timestamp) === stampMillis(entry.timestamp),
  );

/** The fields of a request that goes to a stage. */
export const atStageFields = (status: "Pending" | "In Progress", turn: StageTurn, entry: ActionLog) => ({
  status,
  ...turn,
  actionLogs: arrayUnion(entry),
});

/** The fields of a request that goes back to the person who sent it. */
export const sentBackFields = (submitterId: string, entry: ActionLog) => ({
  status: "Needs Correction",
  currentStepIndex: -1,
  currentStepId: "",
  currentStepName: CORRECTION_STAGE,
  assignees: submitterId ? [submitterId] : [],
  deadline: null,
  actionLogs: arrayUnion(entry),
});

/** The fields of a request that is over. */
export const settledFields = (status: "Approved" | "Rejected" | "Withdrawn", entry: ActionLog) => ({
  status,
  currentStepIndex: -1,
  currentStepId: "",
  currentStepName: "",
  assignees: [] as string[],
  deadline: null,
  actionLogs: arrayUnion(entry),
});

/** The request in a snapshot, when it is there and still open. */
export function openRequestIn<T extends DecisionRequest>(snapshot: { data: () => unknown }): T | null {
  const request = snapshot.data() as T | undefined;
  return isRequestOpen(request) ? request : null;
}
