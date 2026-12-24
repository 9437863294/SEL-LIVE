"use client";

/**
 * Firestore operations for indents: saving and deleting a draft, the workflow transitions, and
 * cancelling.
 *
 * The rules live in project-management-indent-workflow.ts and project-management-indent-cancel.ts
 * (unit-tested); this persists them. Whatever changes an indent's status goes through here, so there
 * is one place that decides what it becomes.
 */

import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocsFromServer,
  serverTimestamp,
  Timestamp,
  type DocumentData,
  type Transaction,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction, setDoc } from "@/lib/firestore-safe-writes";
import type { ActionLog, WorkflowStep } from "@/lib/types";
import {
  canCancelIndent,
  IndentHeldError,
  indentHolds,
  type IndentBuyer,
  type IndentHold,
} from "@/lib/project-management-indent-cancel";
import {
  indentAvailability,
  indentTolerancePct,
  reservedByBoqItem,
  type StoredIndent,
} from "@/lib/project-management-indent-form";
import {
  checkIndentItems,
  doesNotFit,
  IndentQuantityError,
} from "@/lib/project-management-indent-quantities";
import { timestampMillis, type IndentLine } from "@/lib/project-management-indent-register";
import {
  INDENT_COLLECTION,
  isTerminalIndentStatus,
  nextIndentState,
  storedIndentLines,
  submitIndentState,
  type IndentAction,
  type IndentStatus,
} from "@/lib/project-management-indent-workflow";
import { PO_COLLECTION } from "@/lib/purchase-orders";
import { RFQ_COLLECTION } from "@/lib/rfq";

/** What the form hands over: the header fields and the finished lines. */
export interface IndentDraftInput {
  indentDate: string;
  requiredDate: string;
  remarks: string;
  items: IndentLine[];
}

const totalOf = (items: readonly IndentLine[]): number =>
  items.reduce((sum, item) => sum + item.lineTotal, 0);

/** Raises a new indent as a draft. It reserves nothing until it has been submitted and approved. */
export async function createIndentDraft({
  project,
  input,
  actor,
}: {
  project: { mappingId: string; projectName: string; globalProjectId: string };
  input: IndentDraftInput;
  actor: { id: string; name: string };
}): Promise<{ id: string; indentNumber: string }> {
  const reference = doc(collection(db, "projects", project.globalProjectId, INDENT_COLLECTION));
  const indentNumber = `IND-${input.indentDate.replace(/-/g, "")}-${reference.id.slice(0, 5).toUpperCase()}`;
  await setDoc(reference, {
    indentNumber,
    projectMappingId: project.mappingId,
    projectManagementProjectName: project.projectName,
    globalProjectId: project.globalProjectId,
    items: input.items,
    totalAmount: totalOf(input.items),
    indentDate: input.indentDate,
    requiredDate: input.requiredDate,
    remarks: input.remarks,
    status: "Draft",
    // Marks this indent as workflow-aware. Its absence is what grandfathers indents raised
    // before the approval workflow existed — see indentReservesQuantity.
    workflowEnrolled: true,
    currentStepIndex: -1,
    currentStepName: "",
    assignees: [],
    actionLogs: [],
    createdAt: serverTimestamp(),
    createdBy: actor.id,
    createdByName: actor.name,
    updatedAt: serverTimestamp(),
  });
  return { id: reference.id, indentNumber };
}

/**
 * Saves changes to a draft — one never submitted, or one a reviewer sent back for correction. The
 * number, the raiser and the approval history stay as they are.
 *
 * Refused once the indent has left Draft, and when somebody else saved it since it was opened
 * (`openedVersion` is the `updatedAt` it was opened with), so nobody's changes are lost unseen.
 */
export async function updateIndentDraft({
  projectId,
  indentId,
  openedVersion,
  input,
  actor,
}: {
  projectId: string;
  indentId: string;
  openedVersion: number;
  input: IndentDraftInput;
  actor: { id: string; name: string };
}): Promise<void> {
  const reference = doc(db, "projects", projectId, INDENT_COLLECTION, indentId);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(reference);
    if (!current.exists()) throw new Error("This indent no longer exists.");
    const live = current.data() as { status?: string; updatedAt?: unknown; actionLogs?: unknown };
    if (String(live.status) !== "Draft") {
      throw new Error(
        `This indent has been ${
          live.status === "Cancelled" ? "cancelled" : "submitted"
        } since you opened it, so it can no longer be edited.`,
      );
    }
    if (timestampMillis(live.updatedAt) !== openedVersion) {
      throw new Error("Somebody else saved this draft while you had it open. Open it again to see their changes.");
    }

    // Shown to the reviewers of an indent that was sent back; a draft never submitted needs no trail.
    const wasSentBack = Array.isArray(live.actionLogs) && live.actionLogs.length > 0;
    const log: ActionLog = {
      action: "Edited",
      comment: "",
      userId: actor.id,
      userName: actor.name,
      timestamp: Timestamp.now(),
      stepName: "Draft",
    };
    transaction.update(reference, {
      items: input.items,
      totalAmount: totalOf(input.items),
      indentDate: input.indentDate,
      requiredDate: input.requiredDate,
      remarks: input.remarks,
      updatedAt: serverTimestamp(),
      ...(wasSentBack ? { actionLogs: arrayUnion(log) } : {}),
    });
  });
}

/** The RFQs and purchase orders that hold an indent, as the server has them now. */
export async function loadIndentHolds(projectId: string, indentId: string): Promise<IndentHold[]> {
  const read = async (name: string): Promise<IndentBuyer[]> => {
    const snapshot = await getDocsFromServer(collection(db, "projects", projectId, name));
    return snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id }));
  };
  const [rfqs, orders] = await Promise.all([read(RFQ_COLLECTION), read(PO_COLLECTION)]);
  return indentHolds(indentId, rfqs, orders);
}

/**
 * Cancels an indent, with the reason. It gives back the BOQ quantity it held, and an approval that
 * was open ends with it, so nobody is asked to decide on it any more.
 *
 * Refused with an `IndentHeldError` while an RFQ or a purchase order buys for it.
 */
export async function cancelIndent({
  projectId,
  indentId,
  reason,
  actor,
}: {
  projectId: string;
  indentId: string;
  reason: string;
  actor: { id: string; name: string };
}): Promise<void> {
  const reference = doc(db, "projects", projectId, INDENT_COLLECTION, indentId);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(reference);
    if (!current.exists()) throw new Error("This indent no longer exists.");
    const live = current.data() as { status?: string; currentStepName?: string };
    if (!canCancelIndent(String(live.status ?? ""))) {
      throw new Error(`This indent has already been ${String(live.status).toLowerCase()}.`);
    }
    const holds = await loadIndentHolds(projectId, indentId);
    if (holds.length) throw new IndentHeldError(holds);

    const log: ActionLog = {
      action: "Cancelled",
      comment: reason,
      userId: actor.id,
      userName: actor.name,
      timestamp: Timestamp.now(),
      stepName: live.status === "Submitted" ? live.currentStepName || "" : "",
    };
    transaction.update(reference, {
      status: "Cancelled" satisfies IndentStatus,
      cancelledReason: reason,
      cancelledAt: serverTimestamp(),
      cancelledBy: actor.id,
      cancelledByName: actor.name,
      currentStepIndex: -1,
      currentStepName: "",
      assignees: [],
      deadline: null,
      actionLogs: arrayUnion(log),
      updatedAt: serverTimestamp(),
    });
  });
}

/** Deletes a draft for good. Refused once it has left Draft, and while an RFQ or an order is for it. */
export async function deleteDraftIndent(projectId: string, indentId: string): Promise<void> {
  const reference = doc(db, "projects", projectId, INDENT_COLLECTION, indentId);
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(reference);
    if (!current.exists()) return;
    if (String(current.data().status || "Draft") !== "Draft") {
      throw new Error("This indent is no longer a draft, so it cannot be deleted.");
    }
    const holds = await loadIndentHolds(projectId, indentId);
    if (holds.length) throw new IndentHeldError(holds);
    transaction.delete(reference);
  });
}

const boqItemIdsOf = (indent: object): string[] =>
  [...new Set(storedIndentLines(indent).map((line) => String(line.boqItemId ?? "")))].filter(Boolean);

/**
 * Refuses an indent that no longer fits the BOQ, inside the transaction that is about to reserve its
 * quantities: what may be indented on each item is worked out again from the server.
 *
 * The other indents for the same items that could still be approved are read through the transaction
 * too. Two of them approved at the same moment then cannot both go through: one starts over, and
 * finds the quantity taken.
 */
async function assertFitsBoq(
  transaction: Transaction,
  projectId: string,
  indentId: string,
  indent: DocumentData,
): Promise<void> {
  const itemIds = boqItemIdsOf(indent);
  if (!itemIds.length) return;

  const [settings, everyIndent, boqItems] = await Promise.all([
    transaction.get(doc(db, "projectManagementSettings", "general")),
    getDocsFromServer(collection(db, "projects", projectId, INDENT_COLLECTION)),
    Promise.all(itemIds.map((id) => transaction.get(doc(db, "projects", projectId, "boqItems", id)))),
  ]);

  const wanted = new Set(itemIds);
  const others = everyIndent.docs.filter(
    (entry) => entry.id !== indentId && boqItemIdsOf(entry.data()).some((id) => wanted.has(id)),
  );
  const current = await Promise.all(
    others.map(async (entry): Promise<StoredIndent | null> => {
      const isDecided = isTerminalIndentStatus(String(entry.data().status) as IndentStatus);
      const latest = isDecided ? entry : await transaction.get(entry.ref);
      const data = latest.data();
      return data ? ({ id: entry.id, data } as StoredIndent) : null;
    }),
  );
  const reserved = reservedByBoqItem(current.filter((entry): entry is StoredIndent => entry !== null));
  const tolerancePct = indentTolerancePct(settings.data());
  const boqItemOf = new Map(boqItems.map((entry) => [entry.id, entry.data()]));

  const tooMuch = checkIndentItems(storedIndentLines(indent), (id) => {
    const item = boqItemOf.get(id);
    return item && indentAvailability({ ...item, id }, reserved.get(id) ?? 0, tolerancePct);
  }).filter(doesNotFit);
  if (tooMuch.length) throw new IndentQuantityError(tooMuch);
}

interface StepResolvers {
  /** Resolves who owns the step the indent is moving into. Async because assignment can be
   * project/department/amount-based (see workflow-utils.getAssigneeForStep). */
  resolveAssignees: (step: WorkflowStep) => Promise<string[]>;
  /** Deadline for the next step, or null when working hours aren't configured. */
  resolveDeadline: (step: WorkflowStep) => Promise<Date | null>;
}

export interface SubmitIndentParams extends StepResolvers {
  projectId: string;
  indentId: string;
  steps: WorkflowStep[];
  actor: { id: string; name: string };
}

/**
 * Moves a draft indent into the workflow, or straight to Approved when no stage is configured. In
 * that case it has to fit the BOQ, as at a last approval.
 */
export async function submitIndentForApproval({
  projectId,
  indentId,
  steps,
  actor,
  resolveAssignees,
  resolveDeadline,
}: SubmitIndentParams): Promise<IndentTransitionResult> {
  const indentRef = doc(db, "projects", projectId, INDENT_COLLECTION, indentId);
  const transition = submitIndentState(steps);
  const nextStep = transition.currentStepIndex >= 0 ? steps[transition.currentStepIndex] : undefined;

  const assignees = nextStep ? await resolveAssignees(nextStep) : [];
  const deadline = nextStep ? await resolveDeadline(nextStep) : null;

  const log: ActionLog = {
    action: "Submitted",
    comment: "",
    userId: actor.id,
    userName: actor.name,
    timestamp: Timestamp.now(),
    stepName: "Draft",
  };

  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(indentRef);
    if (!current.exists()) throw new Error("This indent no longer exists.");
    if (String(current.data().status) !== "Draft") {
      throw new Error(`This indent has already been ${current.data().status === "Cancelled" ? "cancelled" : "submitted"}.`);
    }
    if (transition.reservesOnCommit) await assertFitsBoq(transaction, projectId, indentId, current.data());

    transaction.update(indentRef, {
      status: transition.status,
      // Marks this indent as workflow-aware. Its absence is what grandfathers the indents raised
      // before this feature — see indentReservesQuantity.
      workflowEnrolled: true,
      currentStepIndex: transition.currentStepIndex,
      currentStepName: transition.currentStepName,
      assignees,
      deadline: deadline ?? null,
      ...(transition.reservesOnCommit ? { approvedAt: serverTimestamp() } : {}),
      actionLogs: arrayUnion(log),
    });
  });

  return { status: transition.status, reserves: transition.reservesOnCommit };
}

export interface IndentTransitionResult {
  status: IndentStatus;
  /** True when the indent just became one that reserves BOQ quantity. */
  reserves: boolean;
}

export interface ActOnIndentParams extends StepResolvers {
  projectId: string;
  indentId: string;
  /** Where the indent stood when the reviewer decided. */
  seen: { status: string; currentStepIndex?: number };
  action: IndentAction;
  comment: string;
  steps: WorkflowStep[];
  actor: { id: string; name: string };
}

/**
 * Applies `action` to an indent and moves it wherever the workflow says next.
 *
 * The write re-checks the step index inside the transaction, so two reviewers acting at the same
 * moment can't both advance the same indent — the second aborts rather than double-approving. The
 * decision is about the stage the reviewer was shown (`seen`): on a list left open while somebody
 * else approved, a second Approve would otherwise have passed the *next* stage as well.
 *
 * The last approval, which reserves the quantities, is refused with an `IndentQuantityError` when
 * they no longer fit the BOQ.
 */
export async function actOnIndent({
  projectId,
  indentId,
  seen,
  action,
  comment,
  steps,
  actor,
  resolveAssignees,
  resolveDeadline,
}: ActOnIndentParams): Promise<IndentTransitionResult> {
  const indentRef = doc(db, "projects", projectId, INDENT_COLLECTION, indentId);

  // Read first, outside the transaction: resolving assignees and deadlines does its own Firestore
  // reads, which a transaction callback must not await on.
  const initial = await getDoc(indentRef);
  if (!initial.exists()) throw new Error("This indent no longer exists.");
  const snapshot = initial.data() as { status?: string; currentStepIndex?: number; currentStepName?: string };
  if (snapshot.status !== seen.status || snapshot.currentStepIndex !== seen.currentStepIndex) {
    throw new Error("Somebody else has already acted on this indent, so your action was not applied. Close this to see where it is now.");
  }

  const transition = nextIndentState(action, snapshot.currentStepIndex ?? 0, steps);
  const nextStep = transition.currentStepIndex >= 0 ? steps[transition.currentStepIndex] : undefined;

  const assignees = nextStep ? await resolveAssignees(nextStep) : [];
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
    const current = await transaction.get(indentRef);
    if (!current.exists()) throw new Error("This indent no longer exists.");
    const live = current.data() as { status?: string; currentStepIndex?: number };

    if (live.currentStepIndex !== snapshot.currentStepIndex || live.status !== snapshot.status) {
      throw new Error("Somebody else has already acted on this indent, so your action was not applied. Close this to see where it is now.");
    }
    if (transition.reservesOnCommit) await assertFitsBoq(transaction, projectId, indentId, current.data());

    transaction.update(indentRef, {
      status: transition.status,
      currentStepIndex: transition.currentStepIndex,
      currentStepName: transition.currentStepName,
      assignees,
      deadline: deadline ?? null,
      ...(transition.reservesOnCommit ? { approvedAt: serverTimestamp() } : {}),
      actionLogs: arrayUnion(log),
    });
  });

  return { status: transition.status, reserves: transition.reservesOnCommit };
}
