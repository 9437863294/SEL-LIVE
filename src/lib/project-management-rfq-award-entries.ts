"use client";

/**
 * Firestore operations for RFQ award approvals.
 *
 * The rules live in project-management-rfq-workflow.ts (pure, unit-tested); this persists them, and
 * on final approval hands off to createPurchaseOrderForAward so the PO is built exactly as the
 * direct award path builds it.
 */

import { arrayUnion, collection, doc, getDoc, serverTimestamp, Timestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction, updateDoc } from "@/lib/firestore-safe-writes";
import type { ActionLog, WorkflowStep } from "@/lib/types";
import type { PoQuotedTerms } from "@/lib/project-management-po-commercial";
import { createPurchaseOrderForAward, type AwardOrder } from "@/lib/project-management-rfq-awards";
import { endedRfqProblem } from "@/lib/project-management-rfq-closing";
import { quotedTerms } from "@/lib/project-management-rfq-comparison";
import { readAward, readQuote } from "@/lib/project-management-rfq-register";
import { failureMessage } from "@/lib/project-management-supply-messages";
import {
  RFQ_AWARD_APPROVAL_COLLECTION,
  initialRfqAwardState,
  nextRfqAwardState,
  type RfqAwardAction,
  type RfqAwardApproval,
  type RfqAwardApprovalItem,
  type RfqAwardStatus,
} from "@/lib/project-management-rfq-workflow";
import { RFQ_COLLECTION, RFQ_QUOTES_SUBCOLLECTION, type RfqItem } from "@/lib/rfq";

interface StepResolvers {
  resolveAssignees: (step: WorkflowStep) => Promise<string[]>;
  resolveDeadline: (step: WorkflowStep) => Promise<Date | null>;
}

export interface RequestAwardApprovalParams extends StepResolvers {
  globalProjectId: string;
  mappingId: string;
  rfq: { id: string; rfqNumber: string; rfqDate: string };
  vendorId: string;
  vendorName: string;
  items: RfqAwardApprovalItem[];
  /** What the order takes from the quote besides the rates: the group's `terms`. */
  quoteTerms?: PoQuotedTerms;
  lowestLandedCost?: number;
  /** Why this vendor, for the reviewer: the first line of the request's history. */
  note?: string;
  steps: WorkflowStep[];
  requestedBy: { id: string; name: string };
}

/** What an award asked for or approved too late is told. */
const NOTHING_TO_AWARD = "nothing can be awarded from it any more";

/**
 * Opens an approval request for one vendor's slice of an award. Refused when the RFQ has been closed
 * since the page was opened, or one of the items is on an order by now: approving such a request
 * would order nothing.
 */
export async function requestRfqAwardApproval({
  globalProjectId,
  mappingId,
  rfq,
  vendorId,
  vendorName,
  items,
  quoteTerms = {},
  lowestLandedCost,
  note = "",
  steps,
  requestedBy,
  resolveAssignees,
  resolveDeadline,
}: RequestAwardApprovalParams): Promise<{ id: string; status: string }> {
  const initial = initialRfqAwardState(steps);
  const firstStep = initial.currentStepIndex >= 0 ? steps[initial.currentStepIndex] : undefined;
  const totalAmount = items.reduce((sum, item) => sum + item.amount, 0);

  const assignees = firstStep ? await resolveAssignees(firstStep) : [];
  const deadline = firstStep ? await resolveDeadline(firstStep) : null;

  const log: ActionLog = {
    action: "Submitted",
    comment: note,
    userId: requestedBy.id,
    userName: requestedBy.name,
    timestamp: Timestamp.now(),
    stepName: "",
  };

  const payload: Omit<RfqAwardApproval, "id"> = {
    rfqId: rfq.id,
    rfqNumber: rfq.rfqNumber,
    rfqDate: rfq.rfqDate,
    vendorId,
    vendorName,
    items,
    totalAmount,
    // Kept even when empty: that says the quote gave none, where an older request says nothing.
    quoteTerms,
    ...(lowestLandedCost != null ? { lowestLandedCost } : {}),
    requestedBy: requestedBy.id,
    requestedByName: requestedBy.name,
    createdAt: serverTimestamp(),
    status: initial.status,
    currentStepIndex: initial.currentStepIndex,
    currentStepName: initial.currentStepName,
    assignees,
    ...(deadline ? { deadline } : {}),
    actionLogs: [log],
    projectId: globalProjectId,
    mappingId,
  };

  const rfqRef = doc(db, "projects", globalProjectId, RFQ_COLLECTION, rfq.id);
  const requestRef = doc(collection(db, "projects", globalProjectId, RFQ_AWARD_APPROVAL_COLLECTION));
  const askedIds = new Set(items.map((item) => item.rfqItemId));
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(rfqRef);
    const problem = endedRfqProblem(current.exists() ? current.data().status : null, NOTHING_TO_AWARD);
    if (problem) throw new Error(problem);
    const rfqItems: RfqItem[] = current.data()?.items ?? [];
    if (rfqItems.some((item) => item.poId && askedIds.has(item.rfqItemId))) {
      throw new Error("Some of these items are on a purchase order by now. Choose from the items still open.");
    }
    transaction.set(requestRef, payload);
  });

  return { id: requestRef.id, status: initial.status };
}

export interface ActOnRfqAwardParams extends StepResolvers {
  globalProjectId: string;
  projectMappingId: string;
  projectManagementProjectName: string;
  globalProjectName: string;
  approvalId: string;
  /** Where the request stood when the reviewer decided. */
  seen: Pick<RfqAwardApproval, "status" | "currentStepIndex">;
  action: RfqAwardAction;
  comment: string;
  steps: WorkflowStep[];
  actor: { id: string; name: string };
}

export interface RfqAwardResult {
  status: RfqAwardStatus;
  /** The draft purchase order the last approval made. */
  order: AwardOrder | null;
  /** Why an approved award has no purchase order, in words for the user. The approval stands. */
  orderError: string;
}

/**
 * The terms the order of this request takes from the quote: as they were kept with it, or, on a
 * request from before that, as the quote is now. A quote that cannot be read costs the order its
 * terms and nothing else; they can be filled in on the draft.
 */
async function termsOf(globalProjectId: string, award: RfqAwardApproval): Promise<PoQuotedTerms> {
  if (award.quoteTerms) return award.quoteTerms;
  try {
    const quote = await getDoc(
      doc(db, "projects", globalProjectId, RFQ_COLLECTION, award.rfqId, RFQ_QUOTES_SUBCOLLECTION, award.vendorId),
    );
    return quote.exists() ? quotedTerms(award, [readQuote(quote.id, quote.data())]) : {};
  } catch (error) {
    console.error("The terms of the quote could not be read for the purchase order:", error);
    return {};
  }
}

const ALREADY_ACTIONED =
  "Somebody else has already acted on this request, so your action was not applied. Close this to see where it is now.";

/**
 * Applies `action` to an award approval and, on final approval, creates the purchase order.
 *
 * The status write happens in a transaction that re-checks the step, so two reviewers can't both
 * advance the same request. The decision is about the stage the reviewer was shown (`seen`): on a
 * list left open while somebody else approved, a second Approve would otherwise have passed the
 * *next* stage as well.
 *
 * PO creation runs after that write rather than inside it: claiming the approval first is what stops
 * a retry from producing a second purchase order. So a PO that could not be made is reported beside
 * the approval, never as an approval that failed.
 *
 * On an RFQ that has been closed the only thing left is to reject the request.
 */
export async function actOnRfqAward({
  globalProjectId,
  projectMappingId,
  projectManagementProjectName,
  globalProjectName,
  approvalId,
  seen,
  action,
  comment,
  steps,
  actor,
  resolveAssignees,
  resolveDeadline,
}: ActOnRfqAwardParams): Promise<RfqAwardResult> {
  const approvalRef = doc(
    db,
    "projects",
    globalProjectId,
    RFQ_AWARD_APPROVAL_COLLECTION,
    approvalId,
  );

  const initial = await getDoc(approvalRef);
  if (!initial.exists()) throw new Error("This award request no longer exists.");
  const snapshot = readAward(initial.id, initial.data());
  if (snapshot.status !== seen.status || snapshot.currentStepIndex !== seen.currentStepIndex) {
    throw new Error(ALREADY_ACTIONED);
  }

  const transition = nextRfqAwardState(action, snapshot.currentStepIndex, steps);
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
    const current = await transaction.get(approvalRef);
    if (!current.exists()) throw new Error("This award request no longer exists.");
    const live = readAward(current.id, current.data());
    if (live.currentStepIndex !== snapshot.currentStepIndex || live.status !== snapshot.status) {
      throw new Error(ALREADY_ACTIONED);
    }
    if (action !== "Reject") {
      const rfq = await transaction.get(doc(db, "projects", globalProjectId, RFQ_COLLECTION, live.rfqId));
      const problem = endedRfqProblem(
        rfq.exists() ? rfq.data().status : null,
        `${NOTHING_TO_AWARD}. Reject this request`,
      );
      if (problem) throw new Error(problem);
    }

    transaction.update(approvalRef, {
      status: transition.status,
      currentStepIndex: transition.currentStepIndex,
      currentStepName: transition.currentStepName,
      assignees,
      deadline: deadline ?? null,
      actionLogs: arrayUnion(log),
    });
  });

  if (!transition.createsPurchaseOrder) {
    return { status: transition.status, order: null, orderError: "" };
  }

  const terms = await termsOf(globalProjectId, snapshot);
  let order: AwardOrder;
  try {
    order = await createPurchaseOrderForAward({
      globalProjectId,
      projectMappingId,
      projectManagementProjectName,
      globalProjectName,
      rfq: { id: snapshot.rfqId, rfqNumber: snapshot.rfqNumber, rfqDate: snapshot.rfqDate },
      group: { vendorId: snapshot.vendorId, vendorName: snapshot.vendorName, items: snapshot.items, terms },
      actor,
    });
  } catch (error) {
    console.error("The award is approved, but its purchase order was not created:", error);
    return {
      status: transition.status,
      order: null,
      orderError: failureMessage(error, "The connection was lost before it was saved."),
    };
  }

  try {
    await updateDoc(approvalRef, { poCreatedAt: serverTimestamp(), poIds: [order.poId] });
  } catch (error) {
    // The order exists and the RFQ's items point to it; only this request does not say so.
    console.error("Failed to note the purchase order on the award request:", error);
  }
  return { status: transition.status, order, orderError: "" };
}
