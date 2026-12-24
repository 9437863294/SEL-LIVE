"use client";

/**
 * The result of an inspection call on its way through the approval stages: what is sent, who is
 * asked, and what each answer does to it.
 *
 * What the stages decide is the result, not the call: a call is only a request to come and look. So
 * the quantity offered stays under inspection until the last stage approves. That approval records
 * the result through `recordInspectionResult`, the function the register records with, so the
 * quantity moves the same way whoever decides.
 *
 * A result that accepts nothing is never sent here. It lets no material proceed, so it is recorded
 * at once, as it always was.
 */

import {
  collection,
  doc,
  getDocFromServer,
  runTransaction,
  serverTimestamp,
  type Transaction,
} from "firebase/firestore";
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
  type StageTurn,
} from "@/lib/project-management-decision-requests";
import {
  actRefusal,
  isInStages,
  isSentBack,
  needsReason,
  stageIndexNow,
  stageOutcome,
  versionOf,
  type StageActionName,
  type StageOutcome,
} from "@/lib/project-management-decision-stages";
import {
  INSPECTION_CALL_COLLECTION,
  INSPECTION_CALL_ITEM_COLLECTION,
  resultStatusFor,
  type InspectionCall,
  type InspectionCallItem,
} from "@/lib/project-management-inspection-quantity";
import {
  callLineRefs,
  readCallLines,
  recordInspectionResult,
  resultRequestRef,
  type InspectionActor,
  type InspectionResultLine,
} from "@/lib/project-management-inspection-service";
import {
  DEFAULT_INSPECTION_RESULT_STEPS,
  INSPECTION_RESULT_APPROVAL_COLLECTION,
  INSPECTION_RESULT_WORKFLOW_DOC_ID,
  TAKEN_BACK,
  type InspectionResultApproval,
  type ResultRequestLine,
} from "@/lib/project-management-inspection-workflow";
import type { SavedOutcome } from "@/lib/project-management-mc-records";
import { itemLabelOf, round3 } from "@/lib/project-management-mc-register";
import { toNumber } from "@/lib/quantity-format";
import type { ActionLog, WorkflowStep } from "@/lib/types";
import { sameStages } from "@/lib/workflow-editor";

/** What a result takes with it into the approval stages. */
export interface ResultApprovalOpening {
  turn: StageTurn;
  mappingId: string;
  /** Accepted quantity at the order's rates, as the approver rules were given it. */
  totalAmount: number;
}

/**
 * The first stage for a result about to be recorded, as the workflow is set now; null when it is
 * recorded at once. One that was sent back goes through the stages again whatever the choice is now,
 * as long as there are any.
 */
export async function openResultApproval({
  wasSentBack,
  results,
  mappingId,
  totalAmount,
  resolvers,
}: {
  wasSentBack: boolean;
  results: readonly InspectionResultLine[];
  mappingId: string;
  totalAmount: number;
  resolvers: StageResolvers;
}): Promise<ResultApprovalOpening | null> {
  if (!results.some((line) => toNumber(line.acceptedQty) > 0)) return null;
  const { route, steps } = await readDecisionWorkflow(
    INSPECTION_RESULT_WORKFLOW_DOC_ID,
    DEFAULT_INSPECTION_RESULT_STEPS,
  );
  if (!steps.length || (route === "register" && !wasSentBack)) return null;
  return { turn: await turnAt(steps, 0, resolvers, "the result was not sent"), mappingId, totalAmount };
}

const itemRef = (globalProjectId: string, itemId: string) =>
  doc(db, "projects", globalProjectId, INSPECTION_CALL_ITEM_COLLECTION, itemId);

/**
 * Sends a result to the first stage. Its lines are marked as being in approval in the same
 * transaction, so that nobody records them a second time meanwhile. No quantity moves yet.
 *
 * With `requestId`, a result that came back is sent again: it stays the same request, with its trail.
 */
export async function sendResultForApproval({
  globalProjectId,
  callId,
  requestId,
  inspectionDate,
  inspectorName,
  results,
  approval,
  actor,
}: {
  globalProjectId: string;
  callId: string;
  requestId?: string;
  inspectionDate: string;
  inspectorName: string;
  results: readonly InspectionResultLine[];
  approval: ResultApprovalOpening;
  actor: InspectionActor;
}): Promise<{ requestId: string }> {
  const requestRef = requestId
    ? resultRequestRef(globalProjectId, requestId)
    : doc(collection(db, "projects", globalProjectId, INSPECTION_RESULT_APPROVAL_COLLECTION));
  const callRef = doc(db, "projects", globalProjectId, INSPECTION_CALL_COLLECTION, callId);
  const lineRefs = await callLineRefs(globalProjectId, callId);
  const resultById = new Map(results.map((result) => [result.itemId, result]));
  const entry = trailEntry("Submitted", actor, "Draft");

  await runTransaction(db, async (transaction) => {
    const request = (await transaction.get(requestRef)).data() as InspectionResultApproval | undefined;
    if (isOnRecord(request, entry)) return;
    if (requestId && !isSentBack(request)) {
      throw new Error("This result has been sent again or closed meanwhile. Reload the page to see how it stands.");
    }
    const call = (await transaction.get(callRef)).data() as InspectionCall | undefined;
    if (!call) throw new Error("This inspection call no longer exists.");
    if (call.status !== "Called" && call.status !== "Partially Inspected") {
      throw new Error(`This call is already ${call.status.toLowerCase()}. Reload the page to see how it stands.`);
    }
    const own = await readCallLines(transaction, lineRefs);
    const sent = own.filter((item) => resultById.has(item.id) && item.status === "Pending");
    if (sent.length < resultById.size) {
      throw new Error(
        "One of these lines has got its result, or was cancelled, while this was open. Reload the page to see how the call stands.",
      );
    }
    const elsewhere = [
      ...new Set(sent.flatMap((item) => (item.approvalId && item.approvalId !== requestRef.id ? item.approvalId : []))),
    ];
    const others = await Promise.all(elsewhere.map((id) => transaction.get(resultRequestRef(globalProjectId, id))));
    if (others.some((other) => other.exists() && !isClosed(other.data() as InspectionResultApproval))) {
      throw new Error("The result of one of these lines has been sent for approval already. Reload the page to see where it is.");
    }

    const lines = sent.map((item): ResultRequestLine => {
      const result = resultById.get(item.id)!;
      return {
        itemId: item.id,
        poId: item.poId,
        poNumber: item.poNumber,
        poLineId: item.poLineId,
        ...(item.boqItemId ? { boqItemId: item.boqItemId } : {}),
        itemDescription: item.itemDescription,
        unit: item.unit,
        offeredQty: toNumber(item.offeredQty),
        acceptedQty: Math.min(toNumber(result.acceptedQty), toNumber(item.offeredQty)),
        punchItems: result.punchItems ?? [],
        ...(result.serials?.length ? { serials: result.serials } : {}),
        remarks: result.remarks?.trim() ?? "",
      };
    });
    const poIds = [...new Set(lines.map((line) => line.poId))];
    const punchItems = lines.flatMap((line) => line.punchItems);
    const qtyOffered = round3(lines.reduce((sum, line) => sum + line.offeredQty, 0));
    const qtyAccepted = round3(lines.reduce((sum, line) => sum + line.acceptedQty, 0));

    transaction.set(
      requestRef,
      {
        callId,
        callNumber: call.callNumber,
        vendorName: call.vendorName ?? "",
        results: lines,
        totalAmount: approval.totalAmount,
        boqItemId: "",
        boqSlNo: "",
        description: itemLabelOf(lines),
        poId: poIds.length === 1 ? poIds[0] : "",
        poNumber: [...new Set(lines.map((line) => line.poNumber))].join(", "),
        result: resultStatusFor(qtyAccepted, punchItems),
        inspectionDate,
        inspectorName: inspectorName.trim(),
        remarks: "",
        qtyOffered,
        qtyAccepted,
        qtyRejected: round3(qtyOffered - qtyAccepted),
        punchItems,
        serials: lines.flatMap((line) => line.serials ?? []),
        requestedBy: actor.id,
        requestedByName: actor.name,
        ...(request ? {} : { createdAt: serverTimestamp() }),
        projectId: globalProjectId,
        mappingId: approval.mappingId,
        ...atStageFields("Pending", approval.turn, entry),
      },
      { merge: true },
    );
    for (const item of own) {
      const isSent = resultById.has(item.id);
      if (isSent) {
        transaction.update(itemRef(globalProjectId, item.id), { approvalId: requestRef.id });
      } else if (item.approvalId === requestRef.id && item.status === "Pending") {
        // Left out this time: it waits for its own result again.
        transaction.update(itemRef(globalProjectId, item.id), { approvalId: "" });
      }
    }
  });
  return { requestId: requestRef.id };
}

const isClosed = (request: InspectionResultApproval): boolean => !isInStages(request) && !isSentBack(request);

/** Frees the lines of a result that was refused, so that they can be recorded again. */
async function linesToFree(
  transaction: Transaction,
  globalProjectId: string,
  request: InspectionResultApproval,
): Promise<InspectionCallItem[]> {
  const snapshots = await Promise.all(
    (request.results ?? []).map((line) => transaction.get(itemRef(globalProjectId, line.itemId))),
  );
  return snapshots.flatMap((snapshot) => {
    const item = snapshot.data() as InspectionCallItem | undefined;
    return item && item.status === "Pending" && item.approvalId === request.id ? [{ ...item, id: snapshot.id }] : [];
  });
}

/** Applies one stage's answer to the result of an inspection call. */
export async function actOnResultApproval({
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
  request: InspectionResultApproval;
  action: StageActionName;
  comment: string;
  /** The stages as the person acting has them on screen. */
  steps: readonly WorkflowStep[];
  actor: InspectionActor;
  resolvers: StageResolvers;
}): Promise<SavedOutcome & { outcome: StageOutcome }> {
  if (needsReason(action) && !comment.trim()) {
    throw new Error("Give the reason, so that whoever recorded the result knows what to do.");
  }
  const live = await readDecisionWorkflow(INSPECTION_RESULT_WORKFLOW_DOC_ID, DEFAULT_INSPECTION_RESULT_STEPS);
  if (!sameStages(live.steps, steps)) {
    throw new Error("The approval stages were changed a moment ago. Look at the stage as it is now, then try again.");
  }
  const stage = steps[stageIndexNow(request, steps)];
  if (!stage) throw new Error("This is not waiting at a stage. The register shows how it stands.");

  const outcome = stageOutcome(action, request, steps);
  const seen = versionOf(request);
  const entry = trailEntry(action, actor, request.currentStepName || stage.name, comment);
  const requestRef = resultRequestRef(globalProjectId, request.id);

  if (outcome.kind === "approved") {
    const itemsPending = await recordApproved({ globalProjectId, request, actor, seen, entry });
    return { outcome, itemsPending };
  }

  const turn =
    outcome.kind === "next" ? await turnAt(steps, outcome.index, resolvers, "it stays at this stage") : null;
  await runTransaction(db, async (transaction) => {
    const now = (await transaction.get(requestRef)).data() as InspectionResultApproval | undefined;
    if (isOnRecord(now, entry)) return;
    const refusal = actRefusal(now, seen, actor.id);
    if (refusal) throw new Error(refusal);
    if (turn) {
      transaction.update(requestRef, atStageFields("In Progress", turn, entry));
      return;
    }
    if (outcome.kind === "sentBack") {
      transaction.update(requestRef, sentBackFields(request.requestedBy, entry));
      return;
    }
    const freed = await linesToFree(transaction, globalProjectId, request);
    transaction.update(requestRef, settledFields("Rejected", entry));
    freed.forEach((item) => transaction.update(itemRef(globalProjectId, item.id), { approvalId: "" }));
  });
  return { outcome, itemsPending: false };
}

/**
 * Records an approved result. It is saved first and the item statuses after it, so after an error the
 * request is read back. Resolves to whether those statuses are still to be updated.
 */
async function recordApproved({
  globalProjectId,
  request,
  actor,
  seen,
  entry,
}: {
  globalProjectId: string;
  request: InspectionResultApproval;
  actor: InspectionActor;
  seen: ReturnType<typeof versionOf>;
  entry: ActionLog;
}): Promise<boolean> {
  try {
    await recordInspectionResult({
      globalProjectId,
      callId: request.callId ?? "",
      inspectionDate: request.inspectionDate,
      inspectorName: request.inspectorName,
      results: request.results ?? [],
      actor,
      stage: { requestId: request.id, seen, entry, update: settledFields("Approved", entry) },
    });
    return false;
  } catch (error) {
    const now = await getDocFromServer(resultRequestRef(globalProjectId, request.id)).catch(() => null);
    if (!isOnRecord(now?.data() as InspectionResultApproval | undefined, entry)) throw error;
    console.error("The result was recorded, but the item statuses were not updated:", error);
    return true;
  }
}

/**
 * Takes a result back from its stage to correct it. Whoever takes it back has it then, as if it had
 * been sent back to them.
 */
export async function takeBackResult({
  globalProjectId,
  requestId,
  actor,
}: {
  globalProjectId: string;
  requestId: string;
  actor: InspectionActor;
}): Promise<void> {
  const requestRef = resultRequestRef(globalProjectId, requestId);
  const entry = trailEntry(TAKEN_BACK, actor, "Draft");
  await runTransaction(db, async (transaction) => {
    const now = (await transaction.get(requestRef)).data() as InspectionResultApproval | undefined;
    if (isOnRecord(now, entry)) return;
    if (!isInStages(now)) {
      throw new Error("This result is no longer in approval. Reload the page to see how it stands.");
    }
    transaction.update(requestRef, sentBackFields(actor.id, entry));
  });
}
