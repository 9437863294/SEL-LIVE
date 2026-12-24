"use client";

/**
 * Firestore operations for RFQs: raising one with a quote waiting for each vendor, recording what a
 * vendor quoted, closing one, and deleting a draft.
 *
 * An RFQ and its vendors' quotes are separate documents, so they are written together: a connection
 * dropped halfway used to leave an RFQ with no quotes to enter rates on, and a deleted draft left
 * its quotes behind.
 */

import {
  arrayUnion,
  collection,
  doc,
  getDocs,
  getDocsFromServer,
  query,
  serverTimestamp,
  Timestamp,
  where,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import type { PmCheckLevel } from "@/lib/project-management-checks";
import { checkIndentApproval } from "@/lib/project-management-indent-approval";
import { INDENT_COLLECTION } from "@/lib/project-management-indent-workflow";
import {
  RfqAwardWaitingError,
  canCloseRfq,
  closedRfqStatus,
  endedRfqProblem,
} from "@/lib/project-management-rfq-closing";
import { endedIndentsProblem } from "@/lib/project-management-rfq-form";
import { quoteFigures, type QuoteInput } from "@/lib/project-management-rfq-quote-form";
import { holdsRfqOpen, readAward, readRfq } from "@/lib/project-management-rfq-register";
import {
  RFQ_AWARD_APPROVAL_COLLECTION,
  isTerminalRfqAwardStatus,
  type RfqAwardApproval,
  type RfqAwardStatus,
} from "@/lib/project-management-rfq-workflow";
import {
  RFQ_COLLECTION,
  RFQ_QUOTES_SUBCOLLECTION,
  generateRfqNumber,
  type RfqItem,
  type RfqStatus,
} from "@/lib/rfq";
import type { ActionLog } from "@/lib/types";

export interface NewRfq {
  rfqDate: string;
  dueDate: string;
  remarks: string;
  items: RfqItem[];
  vendors: ReadonlyArray<{ id: string; name: string }>;
}

/**
 * Raises an RFQ as a draft, with a quote waiting to be filled in for each vendor. Refused when one of
 * its indents has been cancelled or turned down since the form was opened, or is not approved while
 * Settings › Checks says that it has to be.
 */
export async function createRfq({
  project,
  input,
  approvalLevel,
  actor,
}: {
  project: { mappingId: string; projectName: string; globalProjectId: string; globalProjectName: string };
  input: NewRfq;
  /** "Indent approved before it is bought", as Settings › Checks has it now. */
  approvalLevel: PmCheckLevel;
  actor: { id: string; name: string };
}): Promise<{ id: string; rfqNumber: string }> {
  const reference = doc(collection(db, "projects", project.globalProjectId, RFQ_COLLECTION));
  const rfqNumber = generateRfqNumber(input.rfqDate, reference.id);
  const indentNumbers = new Map(input.items.map((item) => [item.sourceIndentId, item.sourceIndentNumber]));
  const indentIds = [...indentNumbers.keys()].filter(Boolean);
  await runTransaction(db, async (transaction) => {
    const indents = await Promise.all(
      indentIds.map((id) =>
        transaction.get(doc(db, "projects", project.globalProjectId, INDENT_COLLECTION, id)),
      ),
    );
    const problem = endedIndentsProblem(
      indents.map((indent) => ({
        indentNumber: indentNumbers.get(indent.id) || "An indent",
        status: indent.data()?.status,
        exists: indent.exists(),
      })),
    );
    if (problem) throw new Error(problem);
    const approval = checkIndentApproval(
      approvalLevel,
      indents.map((indent) => ({
        indentNumber: indentNumbers.get(indent.id) || "An indent",
        status: String(indent.data()?.status ?? ""),
        workflowEnrolled: indent.data()?.workflowEnrolled === true,
      })),
    );
    if (approval.isStopped) throw new Error(approval.message);

    transaction.set(reference, {
      rfqNumber,
      rfqDate: input.rfqDate,
      dueDate: input.dueDate,
      projectMappingId: project.mappingId,
      projectManagementProjectName: project.projectName,
      globalProjectId: project.globalProjectId,
      globalProjectName: project.globalProjectName,
      items: input.items,
      vendorIds: input.vendors.map((vendor) => vendor.id),
      vendorNames: input.vendors.map((vendor) => vendor.name),
      remarks: input.remarks,
      status: "Draft",
      // Marks this RFQ as workflow-aware, so confirming an award on it opens an approval request
      // instead of creating a purchase order outright. Its absence is what grandfathers RFQs
      // raised before the award workflow existed — see rfqAwardRequiresApproval.
      workflowEnrolled: true,
      createdAt: serverTimestamp(),
      createdBy: actor.id,
      createdByName: actor.name,
      updatedAt: serverTimestamp(),
    });
    for (const vendor of input.vendors) {
      transaction.set(doc(reference, RFQ_QUOTES_SUBCOLLECTION, vendor.id), {
        vendorId: vendor.id,
        vendorName: vendor.name,
        status: "Pending",
        items: [],
        totalAmount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  });
  return { id: reference.id, rfqNumber };
}

/** Records or corrects a vendor's quote. Refused once the RFQ has been closed. */
export async function saveQuote({
  projectId,
  rfqId,
  vendor,
  items,
  input,
}: {
  projectId: string;
  rfqId: string;
  vendor: { id: string; name: string };
  items: readonly RfqItem[];
  input: QuoteInput;
}): Promise<void> {
  const { rates: _rates, ...terms } = input;
  const reference = doc(db, "projects", projectId, RFQ_COLLECTION, rfqId);
  await runTransaction(db, async (transaction) => {
    const rfq = await transaction.get(reference);
    const problem = endedRfqProblem(rfq.exists() ? rfq.data().status : null, "no quote can be entered on it any more");
    if (problem) throw new Error(problem);
    transaction.set(
      doc(reference, RFQ_QUOTES_SUBCOLLECTION, vendor.id),
      {
        vendorId: vendor.id,
        vendorName: vendor.name,
        status: "Received",
        ...terms,
        ...quoteFigures(items, input),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  });
}

/** An RFQ's award requests as the server has them now. */
export async function loadRfqAwardRequests(projectId: string, rfqId: string): Promise<RfqAwardApproval[]> {
  const snapshot = await getDocsFromServer(
    query(collection(db, "projects", projectId, RFQ_AWARD_APPROVAL_COLLECTION), where("rfqId", "==", rfqId)),
  );
  return snapshot.docs.map((entry) => readAward(entry.id, entry.data()));
}

/**
 * Closes an RFQ, with the reason: cancelled when nothing came of it, closed when some of it was
 * awarded. Its items without a purchase order can go on another RFQ from then on.
 *
 * Refused with an `RfqAwardWaitingError` while an award on it waits for somebody's approval. Any other
 * undecided request ends with it: one that was sent back, as there is nothing left to correct, and
 * one that nobody can decide on.
 */
export async function closeRfq({
  projectId,
  rfqId,
  reason,
  stageCount,
  actor,
}: {
  projectId: string;
  rfqId: string;
  reason: string;
  /** How many approval stages are configured. */
  stageCount: number;
  actor: { id: string; name: string };
}): Promise<RfqStatus> {
  const reference = doc(db, "projects", projectId, RFQ_COLLECTION, rfqId);
  const requestRef = (id: string) => doc(db, "projects", projectId, RFQ_AWARD_APPROVAL_COLLECTION, id);
  return runTransaction(db, async (transaction) => {
    const current = await transaction.get(reference);
    const problem = endedRfqProblem(current.exists() ? current.data().status : null, "there is nothing left to close");
    if (problem) throw new Error(problem);
    const rfq = readRfq(current.id, current.data() ?? {});
    if (!canCloseRfq(rfq)) {
      throw new Error("Every item of this RFQ is on a purchase order, so there is nothing left to close.");
    }

    // Read again through the transaction, so one decided at this moment does not slip past.
    const undecided = (await loadRfqAwardRequests(projectId, rfqId)).filter(
      (request) => !isTerminalRfqAwardStatus(request.status),
    );
    const requests = (await Promise.all(undecided.map(({ id }) => transaction.get(requestRef(id)))))
      .filter((entry) => entry.exists())
      .map((entry) => readAward(entry.id, entry.data() ?? {}))
      .filter((request) => !isTerminalRfqAwardStatus(request.status));
    const waiting = requests.filter((request) => holdsRfqOpen(request, stageCount));
    if (waiting.length) throw new RfqAwardWaitingError(waiting);

    const status = closedRfqStatus(rfq.items);
    transaction.update(reference, {
      status,
      closedReason: reason,
      closedAt: serverTimestamp(),
      closedBy: actor.id,
      closedByName: actor.name,
      closedFromStatus: rfq.status,
      updatedAt: serverTimestamp(),
    });
    for (const request of requests) {
      const log: ActionLog = {
        action: "RFQ closed",
        comment: reason,
        userId: actor.id,
        userName: actor.name,
        timestamp: Timestamp.now(),
        stepName: request.currentStepName,
      };
      transaction.update(requestRef(request.id), {
        status: "Rejected" satisfies RfqAwardStatus,
        currentStepIndex: -1,
        currentStepName: "",
        assignees: [],
        deadline: null,
        actionLogs: arrayUnion(log),
      });
    }
    return status;
  });
}

/**
 * Deletes a draft RFQ with its quotes. Refused once it has left Draft, and while an award on it
 * waits for approval: approving that request would order from an RFQ that is not there.
 */
export async function deleteDraftRfq(projectId: string, rfqId: string): Promise<void> {
  const reference = doc(db, "projects", projectId, RFQ_COLLECTION, rfqId);
  const [quotes, requests] = await Promise.all([
    getDocs(collection(reference, RFQ_QUOTES_SUBCOLLECTION)),
    getDocs(
      query(
        collection(db, "projects", projectId, RFQ_AWARD_APPROVAL_COLLECTION),
        where("rfqId", "==", rfqId),
      ),
    ),
  ]);
  if (requests.docs.some((entry) => !isTerminalRfqAwardStatus((entry.data() as RfqAwardApproval).status))) {
    throw new Error("An award on this RFQ is waiting for approval, so it cannot be deleted.");
  }
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(reference);
    if (!current.exists()) return;
    if (current.data().status !== "Draft") {
      throw new Error("This RFQ is no longer a draft, so it cannot be deleted.");
    }
    quotes.docs.forEach((quote) => transaction.delete(quote.ref));
    transaction.delete(reference);
  });
}
