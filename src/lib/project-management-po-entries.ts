"use client";

/**
 * Firestore operations for purchase order issue approvals.
 *
 * The rules live in project-management-po-workflow.ts (pure, unit-tested); this persists them, and
 * on final approval flips the PO itself to Issued. That flip is the only thing that turns a draft
 * into a commitment, so it happens in the same transaction that settles the approval — an approved
 * request can never be left recorded as approved with the PO still sitting in Draft.
 */

import {
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDoc,
  getDocsFromServer,
  query,
  serverTimestamp,
  Timestamp,
  where,
  type DocumentReference,
  type Transaction,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { poValue } from "@/lib/project-management-po-commercial";
import { isSameRevision } from "@/lib/project-management-po-record";
import type { ActionLog, WorkflowStep } from "@/lib/types";
import { PO_COLLECTION, type PurchaseOrder } from "@/lib/purchase-orders";
import {
  PO_ISSUE_APPROVAL_COLLECTION,
  PO_REQUEST_LOG,
  initialPoIssueState,
  isSameIssueStand,
  isTerminalPoIssueStatus,
  mustBeSentAgain,
  nextPoIssueState,
  type PoIssueAction,
  type PoIssueApproval,
  type PoIssueException,
} from "@/lib/project-management-po-workflow";

const requestsOf = (globalProjectId: string) =>
  collection(db, "projects", globalProjectId, PO_ISSUE_APPROVAL_COLLECTION);

/**
 * The open requests of one order, found by a search. A transaction can only read documents by id, so
 * this comes before it; the request an order names itself (`issueRequestId`) is read in it.
 */
export async function openIssueRequestIds(globalProjectId: string, poId: string): Promise<string[]> {
  const answer = await getDocsFromServer(query(requestsOf(globalProjectId), where("poId", "==", poId)));
  return answer.docs
    .filter((entry) => !isTerminalPoIssueStatus((entry.data() as PoIssueApproval).status))
    .map((entry) => entry.id);
}

export interface OpenIssueRequest {
  reference: DocumentReference;
  request: PoIssueApproval;
}

/** The requests with these ids that are still open, as they are in this transaction. */
export async function readOpenIssueRequests(
  transaction: Transaction,
  globalProjectId: string,
  ids: ReadonlyArray<string | undefined>,
): Promise<OpenIssueRequest[]> {
  const known = [...new Set(ids)].filter((id): id is string => Boolean(id));
  const found = await Promise.all(
    known.map(async (id) => {
      const reference = doc(requestsOf(globalProjectId), id);
      return { reference, snapshot: await transaction.get(reference) };
    }),
  );
  return found.flatMap(({ reference, snapshot }) => {
    if (!snapshot.exists()) return [];
    const request = { ...snapshot.data(), id: snapshot.id } as PoIssueApproval;
    return isTerminalPoIssueStatus(request.status) ? [] : [{ reference, request }];
  });
}

interface StepResolvers {
  resolveAssignees: (step: WorkflowStep) => Promise<string[]>;
  resolveDeadline: (step: WorkflowStep) => Promise<Date | null>;
}

export interface RequestPoIssueApprovalParams extends StepResolvers {
  globalProjectId: string;
  mappingId: string;
  /** The order as the page shows it: what is asked for is what the buyer was looking at. */
  po: PurchaseOrder;
  exceptions: PoIssueException[];
  overrideReason?: string;
  steps: WorkflowStep[];
  requestedBy: { id: string; name: string };
}

/**
 * Sends a draft for approval, or issues it outright when no workflow applies.
 *
 * One transaction, with the order read again in it: refused when the order is no longer a draft,
 * when somebody changed it since the page read it (the request would ask for other figures than the
 * order holds), and when a request for it is already with a reviewer. The order names its request
 * from then on, so two people pressing Send at once cannot make two of them.
 *
 * A request that was sent back is not replaced: it starts again at the first stage with the order as
 * it is now, and keeps what was decided on it before.
 */
export async function requestPoIssueApproval({
  globalProjectId,
  mappingId,
  po,
  exceptions,
  overrideReason,
  steps,
  requestedBy,
  resolveAssignees,
  resolveDeadline,
}: RequestPoIssueApprovalParams): Promise<{ id: string; status: string; issued: boolean }> {
  const initial = initialPoIssueState(steps);
  const firstStep = initial.currentStepIndex >= 0 ? steps[initial.currentStepIndex] : undefined;

  const assignees = firstStep ? await resolveAssignees(firstStep) : [];
  const deadline = firstStep ? await resolveDeadline(firstStep) : null;

  const { hasTerms, payable, gstPct } = poValue(po);
  const poRef = doc(db, "projects", globalProjectId, PO_COLLECTION, po.id);
  const newRef = doc(requestsOf(globalProjectId));
  const earlier = await openIssueRequestIds(globalProjectId, po.id);

  const id = await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(poRef);
    if (!snapshot.exists()) throw new Error("This purchase order no longer exists.");
    const live = snapshot.data() as PurchaseOrder;
    if (live.status !== "Draft") {
      throw new Error("Only a draft purchase order can be submitted for issue approval.");
    }

    const open = await readOpenIssueRequests(transaction, globalProjectId, [...earlier, live.issueRequestId]);
    const waiting = open.find(({ request }) => request.status !== "Needs Correction")?.request;
    if (waiting) {
      throw new Error(
        `This order was already sent for approval${waiting.currentStepName ? ` and is at ${waiting.currentStepName}` : ""}. Reload the page to see it.`,
      );
    }
    if (!isSameRevision(po, live)) {
      throw new Error(
        "Somebody else changed this order after you opened it. Reload the page and look at it again before you send it.",
      );
    }

    /** What the reviewers are asked, and where it starts. */
    const asked = {
      poNumber: po.poNumber,
      poDate: po.poDate,
      vendorId: po.vendorId,
      vendorName: po.vendorName,
      totalAmount: po.totalAmount,
      itemCount: po.items?.length ?? 0,
      exceptions,
      status: initial.status,
      currentStepIndex: initial.currentStepIndex,
      currentStepName: initial.currentStepName,
      assignees,
      ...(initial.issuesPurchaseOrder ? { issuedAt: serverTimestamp() } : {}),
    };

    const sentBack = open[0];
    const requestRef = sentBack?.reference ?? newRef;
    if (sentBack) {
      const again: ActionLog = {
        action: PO_REQUEST_LOG.sentAgain,
        comment: "",
        userId: requestedBy.id,
        userName: requestedBy.name,
        timestamp: Timestamp.now(),
        stepName: "",
      };
      transaction.update(requestRef, {
        ...asked,
        payableAmount: hasTerms ? payable : deleteField(),
        gstPct: hasTerms ? gstPct : deleteField(),
        overrideReason: overrideReason || deleteField(),
        orderChangedAt: deleteField(),
        deadline,
        actionLogs: arrayUnion(again),
      });
    } else {
      const payload: Omit<PoIssueApproval, "id"> = {
        poId: po.id,
        ...asked,
        ...(hasTerms ? { payableAmount: payable, gstPct } : {}),
        ...(overrideReason ? { overrideReason } : {}),
        requestedBy: requestedBy.id,
        requestedByName: requestedBy.name,
        createdAt: serverTimestamp(),
        ...(deadline ? { deadline } : {}),
        actionLogs: [],
        projectId: globalProjectId,
        mappingId,
      };
      transaction.set(requestRef, payload);
    }

    transaction.update(poRef, {
      issueRequestId: requestRef.id,
      // No workflow configured — the request is born approved, so issue the PO here rather than
      // leaving it a draft with an approved request pointing at it.
      ...(initial.issuesPurchaseOrder
        ? { status: "Issued", ...acceptedExceptions(exceptions, overrideReason, requestedBy) }
        : {}),
      updatedAt: serverTimestamp(),
    });
    return requestRef.id;
  });

  return { id, status: initial.status, issued: initial.issuesPurchaseOrder };
}

/** Who accepted what the order falls short of, as the issued order keeps it. */
function acceptedExceptions(
  exceptions: readonly PoIssueException[] | undefined,
  reason: string | undefined,
  by: { id: string; name: string },
): Partial<PurchaseOrder> {
  if (!reason) return {};
  return {
    ...(exceptions?.some((exception) => exception.kind === "flow-down") ? { flowDownOverrideReason: reason } : {}),
    ...(exceptions?.some((exception) => exception.kind === "commitment") ? { commitmentOverrideReason: reason } : {}),
    issueOverrideBy: by.id,
    issueOverrideByName: by.name,
  };
}

export interface ActOnPoIssueParams extends StepResolvers {
  globalProjectId: string;
  approvalId: string;
  /** The request as it stood on the reviewer's screen. */
  seen: Pick<PoIssueApproval, "status" | "currentStepIndex" | "actionLogs">;
  action: PoIssueAction;
  comment: string;
  steps: WorkflowStep[];
  actor: { id: string; name: string };
}

/**
 * Applies `action` to an issue request and, on final approval, flips the PO to Issued.
 *
 * Both writes happen in one transaction, which also re-checks where the request stands — so two
 * reviewers can't both advance the same request, and the PO can't be marked Issued twice. The
 * decision is about what the reviewer was shown (`seen`): on a list left open while somebody else
 * approved that stage, Approve would otherwise approve the next one, which this person may not act
 * on, or an order that was corrected and sent again since. An order that was corrected and not sent
 * again yet cannot be approved at all: the request still holds the figures of before.
 */
export async function actOnPoIssue({
  globalProjectId,
  approvalId,
  seen,
  action,
  comment,
  steps,
  actor,
  resolveAssignees,
  resolveDeadline,
}: ActOnPoIssueParams): Promise<{ status: string; issued: boolean }> {
  const approvalRef = doc(requestsOf(globalProjectId), approvalId);

  const initial = await getDoc(approvalRef);
  if (!initial.exists()) throw new Error("This issue request no longer exists.");
  const snapshot = { id: initial.id, ...initial.data() } as PoIssueApproval;
  if (!isSameIssueStand(snapshot, seen)) {
    throw new Error("Somebody else acted on this request first. Look at where it stands now, then decide.");
  }

  const transition = nextPoIssueState(action, snapshot.currentStepIndex, steps);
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

  const poRef = doc(db, "projects", globalProjectId, PO_COLLECTION, snapshot.poId);

  await runTransaction(db, async (transaction) => {
    const currentApproval = await transaction.get(approvalRef);
    if (!currentApproval.exists()) throw new Error("This issue request no longer exists.");
    const live = currentApproval.data() as PoIssueApproval;

    if (!isSameIssueStand(live, snapshot)) {
      throw new Error("This request was already actioned by someone else. Refresh and try again.");
    }
    if (action === "Approve" && mustBeSentAgain(live)) {
      throw new Error("This order was changed after it was sent back. It can be approved once it is sent for approval again.");
    }

    if (transition.issuesPurchaseOrder) {
      const currentPo = await transaction.get(poRef);
      if (!currentPo.exists()) throw new Error("This purchase order no longer exists.");
      if (String(currentPo.data()?.status) !== "Draft") {
        throw new Error("This purchase order is no longer a draft — it may already be issued.");
      }
      transaction.update(poRef, {
        status: "Issued",
        // The approver is who accepted the exceptions, not the buyer who raised them.
        ...acceptedExceptions(live.exceptions, live.overrideReason, actor),
        updatedAt: serverTimestamp(),
      });
    }

    transaction.update(approvalRef, {
      status: transition.status,
      currentStepIndex: transition.currentStepIndex,
      currentStepName: transition.currentStepName,
      assignees,
      deadline: deadline ?? null,
      ...(transition.issuesPurchaseOrder ? { issuedAt: serverTimestamp() } : {}),
      actionLogs: arrayUnion(log),
    });
  });

  return { status: transition.status, issued: transition.issuesPurchaseOrder };
}
