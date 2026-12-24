/**
 * What the JMC screens change on a certificate that is already raised, outside the decision at a
 * stage: giving a stuck one to somebody, and its certified quantities once its run is over. Each is
 * one transaction with a line in the history, and refuses when somebody else was first.
 */

import { Timestamp, arrayUnion, collection, doc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { jmcPlace, type JmcPlace, type JmcRegisterEntry } from "@/lib/project-management-jmc-dashboard";
import { fromServer } from "@/lib/project-management-jmc-desk";
import {
  JMC_CERTIFY_ACTION,
  billsFromJmc,
  jmcCertifiedWords,
  jmcLinesOf,
  sameJmcQuantities,
  withJmcCertified,
  type JmcCertifiedChange,
  type JmcRecord,
} from "@/lib/project-management-jmc-register";
import type { ActionLog, WorkflowStep } from "@/lib/types";
import { ASSIGN_ACTION, assignmentWords, type AssignablePerson } from "@/lib/workflow-assign";
import { resolveAssignment } from "@/lib/workflow-assign-desk";

interface Actor {
  id: string;
  name: string;
}

const entryRefOf = (projectId: string, id: string) => doc(db, "projects", projectId, "jmcEntries", id);

const samePlace = (a: JmcPlace, b: JmcPlace): boolean =>
  a.kind === b.kind && (a.kind !== "stage" || b.kind !== "stage" || a.index === b.index);

/** The numbers of the bills and proforma bills made from a certificate. */
export async function readBillsFromJmc(projectId: string, jmcId: string): Promise<string[]> {
  const read = async (name: "bills" | "proformaBills") =>
    (await getDocs(collection(db, "projects", projectId, name)).then(fromServer)).docs.map((entry) => entry.data());
  const [bills, proforma] = await Promise.all([read("bills"), read("proformaBills")]);
  return billsFromJmc([...bills, ...proforma], jmcId);
}

/** Gives a JMC to the people of a stage or to one person; throws with the reason when it cannot. */
export async function assignJmc({
  projectId,
  record,
  steps,
  choice,
  people,
  actor,
}: {
  projectId: string;
  /** As it was on the screen when somebody chose who gets it. */
  record: JmcRecord;
  steps: readonly WorkflowStep[];
  choice: { stageId: string; personId: string; reason: string };
  people: readonly AssignablePerson[];
  actor: Actor;
}): Promise<{ stageName: string }> {
  const index = steps.findIndex((step) => String(step.id) === choice.stageId);
  const step = steps[index];
  if (!step) throw new Error("That stage is no longer in the workflow. Close this and look again.");
  const { projectId: storedProjectId } = record.entry as { projectId?: unknown };
  const desk = await resolveAssignment(step, choice.personId, {
    projectId: String(storedProjectId || projectId),
    amount: record.value,
  });
  const entryRef = entryRefOf(projectId, record.id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(entryRef);
    if (!snapshot.exists()) throw new Error("This JMC is no longer there.");
    const stored = snapshot.data();
    const place = jmcPlace({ ...stored, id: record.id } as JmcRegisterEntry, steps);
    if (
      !samePlace(place, record.place) ||
      String(stored.assignees ?? []) !== String(record.entry.assignees ?? [])
    ) {
      throw new Error("Somebody has dealt with this JMC since. Close this and look at the list again.");
    }
    const isMoved = place.kind !== "stage" || place.index !== index;
    const log: ActionLog = {
      action: ASSIGN_ACTION,
      comment: assignmentWords({
        assignees: desk.assignees,
        people,
        reason: choice.reason,
        leftStage: isMoved ? String(stored.stage ?? "").trim() : undefined,
        stageName: step.name,
      }),
      userId: actor.id,
      userName: actor.name,
      timestamp: Timestamp.now(),
      stepName: step.name,
    };
    transaction.update(entryRef, {
      ...(isMoved ? { status: index > 0 ? "In Progress" : "Pending" } : {}),
      stage: step.name,
      currentStepId: step.id,
      assignees: desk.assignees,
      deadline: desk.deadline,
      history: arrayUnion(log),
      version: (Number(stored.version) || 0) + 1,
    });
  });
  return { stageName: step.name };
}

/** Writes certified quantities on a JMC that is through its stages; throws with the reason when it cannot. */
export async function certifyFinishedJmc({
  projectId,
  record,
  steps,
  changes,
  reason,
  actor,
}: {
  projectId: string;
  /** As it was on the screen when the quantities were typed. */
  record: JmcRecord;
  steps: readonly WorkflowStep[];
  changes: readonly JmcCertifiedChange[];
  reason: string;
  actor: Actor;
}): Promise<void> {
  const entryRef = entryRefOf(projectId, record.id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(entryRef);
    if (!snapshot.exists()) throw new Error("This JMC is no longer there.");
    const stored = snapshot.data();
    const entry = { ...stored, id: record.id } as JmcRegisterEntry;
    if (jmcPlace(entry, steps).kind !== "through" || !sameJmcQuantities(jmcLinesOf(entry), record.lines)) {
      throw new Error("Somebody has changed this JMC since you opened it. Close this and open it again.");
    }
    const log: ActionLog = {
      action: JMC_CERTIFY_ACTION,
      comment: jmcCertifiedWords(record.lines, changes, reason),
      userId: actor.id,
      userName: actor.name,
      timestamp: Timestamp.now(),
      // It is at no stage any more.
      stepName: "",
    };
    transaction.update(entryRef, {
      items: withJmcCertified(stored.items, changes),
      history: arrayUnion(log),
      version: (Number(stored.version) || 0) + 1,
    });
  });
}
