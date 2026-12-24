"use client";

/**
 * Firestore operations for survey entries.
 *
 * The transition rules live in project-management-survey-workflow.ts (pure, unit-tested); this is
 * the thin layer that persists them. Both the record screen (which can approve immediately when no
 * workflow is configured) and the stage screens (which approve at the final step) go through
 * `applySurveyEntryToBoq`, so there is exactly one place that decides what an approved survey
 * writes onto a BOQ item.
 */

import {
  arrayUnion,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  Timestamp,
  type Transaction,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { ActionLog, WorkflowStep } from "@/lib/types";
import {
  SURVEY_CORRECTED,
  correctionWords,
  hasCorrectionArrived,
  type SurveyMeasured,
  type SurveyRecord,
} from "@/lib/project-management-survey-records";
import {
  SURVEY_ENTRY_COLLECTION,
  initialSurveyState,
  isTerminalSurveyStatus,
  isWithSurveyor,
  nextSurveyState,
  type SurveyAction,
  type SurveyEntry,
} from "@/lib/project-management-survey-workflow";
import { toNumber } from "@/lib/quantity-format";
import { ASSIGN_ACTION, assignmentWords, type AssignablePerson } from "@/lib/workflow-assign";
import { resolveAssignment } from "@/lib/workflow-assign-desk";
import { calculateDeadline, getAssigneeForStep } from "@/lib/workflow-utils";

/** The fields an approved survey writes onto `projects/{projectId}/boqItems/{boqItemId}`. */
function approvedBoqFields(entry: Pick<SurveyEntry, "surveyedQty" | "remarks" | "surveyedBy" | "surveyedByName">) {
  return {
    surveyedQty: entry.surveyedQty,
    surveyRemarks: entry.remarks,
    surveyedBy: entry.surveyedBy,
    surveyedByName: entry.surveyedByName,
    surveyedAt: serverTimestamp(),
  };
}

/**
 * Writes an approved surveyed quantity through to its BOQ item.
 *
 * Used directly by the record screen when a project has no workflow configured — in that case the
 * entry is born approved and there is no stage that would otherwise apply it.
 */
export function applySurveyEntryToBoqInTransaction(
  transaction: Transaction,
  projectId: string,
  entry: Pick<SurveyEntry, "boqItemId" | "surveyedQty" | "remarks" | "surveyedBy" | "surveyedByName">,
) {
  transaction.update(
    doc(db, "projects", projectId, "boqItems", entry.boqItemId),
    approvedBoqFields(entry),
  );
}

export interface ActOnSurveyEntryParams {
  projectId: string;
  entryId: string;
  action: SurveyAction;
  comment: string;
  steps: WorkflowStep[];
  /**
   * The step the reviewer was looking at. When a colleague has already moved the entry on, their
   * decision would otherwise count for the next step — the last of which writes to the BOQ.
   */
  expectedStepIndex: number;
  actor: { id: string; name: string };
  /** Resolves who owns the step the entry is moving into. Async because assignment can be
   * project/department/amount-based (see workflow-utils.getAssigneeForStep). */
  resolveAssignees: (step: WorkflowStep) => Promise<string[]>;
  /** Deadline for the next step, or null when working hours aren't configured. */
  resolveDeadline: (step: WorkflowStep) => Promise<Date | null>;
}

/**
 * Applies `action` to an entry and moves it to wherever the workflow says next.
 *
 * Runs in a transaction and re-reads the entry inside it, so two reviewers acting at the same
 * moment can't both advance the same entry — the second sees the already-moved step and aborts
 * rather than double-approving.
 */
export async function actOnSurveyEntry({
  projectId,
  entryId,
  action,
  comment,
  steps,
  expectedStepIndex,
  actor,
  resolveAssignees,
  resolveDeadline,
}: ActOnSurveyEntryParams): Promise<{ applied: boolean; status: string }> {
  const entryRef = doc(db, "projects", projectId, SURVEY_ENTRY_COLLECTION, entryId);

  // Read first, outside the transaction: resolving assignees and deadlines does its own Firestore
  // reads, which a transaction callback must not await on. The transaction below re-checks that
  // nothing moved in between.
  const initial = await getDoc(entryRef);
  if (!initial.exists()) throw new Error("This survey entry no longer exists.");
  const snapshot = { id: initial.id, ...initial.data() } as SurveyEntry;
  if (isWithSurveyor(snapshot)) {
    throw new Error("This survey is back with the surveyor. It can be decided on once it is sent again.");
  }
  if (snapshot.currentStepIndex !== expectedStepIndex) {
    throw new Error("Somebody else has already dealt with this survey here.");
  }

  const transition = nextSurveyState(action, snapshot.currentStepIndex, steps);
  const nextStep = transition.currentStepIndex >= 0 ? steps[transition.currentStepIndex] : undefined;

  // Sent back, it waits with whoever recorded it, for as long as the correction takes.
  const assignees = nextStep
    ? await resolveAssignees(nextStep)
    : transition.status === "Needs Correction" && snapshot.surveyedBy
      ? [snapshot.surveyedBy]
      : [];
  const deadline = nextStep ? await resolveDeadline(nextStep) : null;

  const log: ActionLog = {
    action,
    comment,
    userId: actor.id,
    userName: actor.name,
    timestamp: Timestamp.now(),
    stepName: snapshot.currentStepName || "",
  };

  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(entryRef);
    if (!current.exists()) throw new Error("This survey entry no longer exists.");
    const live = current.data() as SurveyEntry;

    // Someone else acted between our read and this write.
    if (live.currentStepIndex !== snapshot.currentStepIndex || live.status !== snapshot.status) {
      throw new Error("This entry was already actioned by someone else. Refresh and try again.");
    }

    transaction.update(entryRef, {
      status: transition.status,
      currentStepIndex: transition.currentStepIndex,
      currentStepName: transition.currentStepName,
      assignees,
      ...(deadline ? { deadline } : { deadline: null }),
      ...(transition.applyToBoq ? { appliedAt: serverTimestamp() } : {}),
      actionLogs: arrayUnion(log),
    });

    if (transition.applyToBoq) {
      applySurveyEntryToBoqInTransaction(transaction, projectId, live);
    }
  });

  return { applied: transition.applyToBoq, status: transition.status };
}

/** Who deals with a survey at `step`, and by when: with no working hours set up, by no time in particular. */
export async function surveyStepDesk(
  step: WorkflowStep,
  survey: { projectId: string; amount: number },
): Promise<{ assignees: string[]; deadline: Date | null }> {
  const assignees = await getAssigneeForStep(step, { ...survey, departmentId: "" });
  let deadline: Date | null = null;
  try {
    deadline = await calculateDeadline(new Date(), step.tat);
  } catch {
    // The survey still goes on its way, it just carries no time limit.
  }
  return { assignees, deadline };
}

/**
 * Sends a survey that was sent back for correction again: the corrected values take the place of the
 * old ones, which its history keeps, and it enters at the first stage. It stays the survey of the
 * person who recorded it, whoever corrects it.
 */
export async function sendCorrectedSurvey({
  projectId,
  entryId,
  corrected,
  steps,
  actor,
}: {
  projectId: string;
  entryId: string;
  corrected: SurveyMeasured;
  steps: WorkflowStep[];
  actor: { id: string; name: string };
}): Promise<{ applied: boolean; stageName: string; hasNobody: boolean }> {
  const entryRef = doc(db, "projects", projectId, SURVEY_ENTRY_COLLECTION, entryId);
  const first = await getDoc(entryRef);
  if (!first.exists()) throw new Error("This survey is no longer there.");
  const found = { id: first.id, ...first.data() } as SurveyRecord;

  const target = initialSurveyState(steps);
  const firstStep = target.currentStepIndex >= 0 ? steps[target.currentStepIndex] : undefined;
  const desk = firstStep
    ? await surveyStepDesk(firstStep, { projectId, amount: corrected.surveyedQty * toNumber(found.budgetPrice) })
    : { assignees: [], deadline: null };

  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(entryRef);
    if (!current.exists()) throw new Error("This survey is no longer there.");
    const live = { id: current.id, ...current.data() } as SurveyRecord;
    if (hasCorrectionArrived(live, corrected, actor.id)) return;
    if (!isWithSurveyor(live)) {
      throw new Error("Somebody has already corrected this survey and sent it again.");
    }
    const log: ActionLog = {
      action: SURVEY_CORRECTED,
      comment: correctionWords(live, corrected),
      userId: actor.id,
      userName: actor.name,
      timestamp: Timestamp.now(),
      stepName: "",
    };
    transaction.update(entryRef, {
      ...corrected,
      status: target.status,
      currentStepIndex: target.currentStepIndex,
      currentStepName: target.currentStepName,
      assignees: desk.assignees,
      deadline: desk.deadline,
      actionLogs: arrayUnion(log),
      ...(target.applyToBoq ? { appliedAt: serverTimestamp() } : {}),
    });
    if (target.applyToBoq) {
      applySurveyEntryToBoqInTransaction(transaction, projectId, { ...live, ...corrected });
    }
  });

  return {
    applied: target.applyToBoq,
    stageName: target.applyToBoq ? "" : target.currentStepName,
    hasNobody: Boolean(firstStep) && desk.assignees.length === 0,
  };
}

/**
 * Gives a survey that waits with nobody to somebody, or sends one whose stage was removed to a stage
 * there is. The measurement and what was decided on it stay as they are.
 */
export async function assignSurveyEntry({
  projectId,
  entry,
  steps,
  choice,
  people,
  actor,
}: {
  projectId: string;
  /** As it was on the screen when somebody chose who gets it. */
  entry: SurveyEntry;
  steps: WorkflowStep[];
  choice: { stageId: string; personId: string; reason: string };
  people: readonly AssignablePerson[];
  actor: { id: string; name: string };
}): Promise<{ stageName: string }> {
  const index = steps.findIndex((step) => String(step.id) === choice.stageId);
  const step = steps[index];
  if (!step) throw new Error("That stage is no longer in the workflow. Close this and look again.");
  const desk = await resolveAssignment(step, choice.personId, {
    projectId,
    amount: toNumber(entry.surveyedQty) * toNumber(entry.budgetPrice),
  });
  const isMoved = index !== entry.currentStepIndex;
  const entryRef = doc(db, "projects", projectId, SURVEY_ENTRY_COLLECTION, entry.id);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(entryRef);
    if (!current.exists()) throw new Error("This survey is no longer there.");
    const live = current.data() as SurveyEntry;
    if (
      isTerminalSurveyStatus(live.status) ||
      isWithSurveyor(live) ||
      live.currentStepIndex !== entry.currentStepIndex ||
      String(live.assignees ?? []) !== String(entry.assignees ?? [])
    ) {
      throw new Error("Somebody has dealt with this survey since. Close this and look at the list again.");
    }
    const log: ActionLog = {
      action: ASSIGN_ACTION,
      comment: assignmentWords({
        assignees: desk.assignees,
        people,
        reason: choice.reason,
        leftStage: isMoved ? live.currentStepName || "" : undefined,
        stageName: step.name,
      }),
      userId: actor.id,
      userName: actor.name,
      timestamp: Timestamp.now(),
      stepName: step.name,
    };
    transaction.update(entryRef, {
      ...(isMoved
        ? {
            status: index > 0 ? "In Progress" : "Pending",
            currentStepIndex: index,
            currentStepName: step.name,
          }
        : {}),
      assignees: desk.assignees,
      deadline: desk.deadline,
      actionLogs: arrayUnion(log),
    });
  });
  return { stageName: step.name };
}
