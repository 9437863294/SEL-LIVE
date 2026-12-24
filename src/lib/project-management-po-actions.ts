"use client";

/**
 * What can be done to a purchase order from its own page, besides issuing it: its delivery dates,
 * its signed copy, marking it received, cancelling it, and deleting a draft. Changing what a draft
 * holds is in `project-management-po-update.ts`.
 *
 * Each change reads the order again in the same transaction, so a page left open since the morning
 * cannot mark an order received that somebody cancelled at noon. Each is logged with the order's
 * id, which is what its history lists.
 */

import {
  Timestamp,
  arrayUnion,
  doc,
  serverTimestamp,
} from "firebase/firestore";
import { getDownloadURL, ref as storageRef, uploadBytes } from "firebase/storage";
import { diffFields, logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { storage } from "@/lib/firebase-storage";
import { runTransaction } from "@/lib/firestore-safe-writes";
import {
  MC_PO_LINE_BALANCE_COLLECTION,
  mcPoLineBalanceId,
} from "@/lib/project-management-mc-quantity";
import { openIssueRequestIds, readOpenIssueRequests } from "@/lib/project-management-po-entries";
import { poLineProgress } from "@/lib/project-management-po-progress";
import { poSources, signedCopyPath } from "@/lib/project-management-po-record";
import {
  isLineUnderWay,
  releaseRfqItems,
  rfqItemKey,
  rfqLinesOf,
  rfqPartsOf,
  type PoRfqPart,
} from "@/lib/project-management-po-release";
import { readPoSupplyRecords } from "@/lib/project-management-po-supply";
import {
  PO_ACTIVITY_MODULE,
  PO_REQUEST_LOG,
  nextPoIssueState,
  type PoClosing,
} from "@/lib/project-management-po-workflow";
import { PO_COLLECTION, toNumber, type POStatus, type PurchaseOrder } from "@/lib/purchase-orders";
import { RFQ_COLLECTION, type Rfq } from "@/lib/rfq";
import type { ActionLog, User } from "@/lib/types";

/** The order to change, as the page shows it, and who is changing it. */
export interface PoTarget {
  globalProjectId: string;
  /** For the activity log. */
  projectName: string;
  po: PurchaseOrder;
  user: Pick<User, "id" | "name" | "email">;
}

const orderRef = ({ globalProjectId, po }: PoTarget) =>
  doc(db, "projects", globalProjectId, PO_COLLECTION, po.id);

const GONE = "This purchase order no longer exists. It was deleted meanwhile.";
const nowIs = (status: POStatus): string =>
  `Somebody else changed this order: it is ${String(status).toLowerCase()} now. Close this and reload the page to see it.`;

/**
 * `whileStatus` is what the order must still be for the change to make sense; without it any order
 * can be changed. Returns once it is stored.
 */
async function changeOrder(
  target: PoTarget,
  patch: Record<string, unknown>,
  { whileStatus }: { whileStatus?: readonly POStatus[] } = {},
): Promise<void> {
  const reference = orderRef(target);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists()) throw new Error(GONE);
    const status = snapshot.data().status as POStatus;
    if (whileStatus && !whileStatus.includes(status)) throw new Error(nowIs(status));
    transaction.update(reference, { ...patch, updatedAt: serverTimestamp() });
  });
}

function log({ po, projectName, user }: PoTarget, action: string, details: Record<string, unknown> = {}): void {
  void logUserActivity({
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    module: PO_ACTIVITY_MODULE,
    action,
    recordId: po.id,
    recordRef: po.poNumber,
    details: { poNumber: po.poNumber, project: projectName, ...details },
  });
}

/** The planned delivery window. It can be moved at any time, as deliveries slip after issue too. */
export async function changePoDates(
  target: PoTarget,
  dates: { startDate: string; endDate: string },
): Promise<void> {
  await changeOrder(target, dates);
  log(target, "Change PO Dates", { changes: diffFields(target.po, dates) });
}

export async function markPoReceived(target: PoTarget): Promise<void> {
  await changeOrder(target, { status: "Received" }, { whileStatus: ["Issued"] });
  log(target, "Mark PO as Received", { from: target.po.status, to: "Received" });
}

/**
 * Ends an order: cancels it, or deletes its draft. The same transaction closes its request to be
 * issued, which would otherwise wait on a reviewer's list for an order that is gone, and lets its
 * RFQ items be ordered again, except those something was cleared for. Returns what the RFQs got back.
 */
async function endOrder(target: PoTarget, how: PoClosing, reason: string): Promise<PoRfqPart[]> {
  const { globalProjectId, po, user } = target;
  const reference = orderRef(target);
  const requestIds = await openIssueRequestIds(globalProjectId, po.id);
  // Nothing can be cleared or received against a draft.
  const supply = po.status === "Draft" ? null : await readPoSupplyRecords(globalProjectId, po);

  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists()) throw new Error(GONE);
    const live = { ...snapshot.data(), id: snapshot.id } as PurchaseOrder;
    // Not only "may it still be cancelled": a draft that was issued meanwhile is another decision.
    if (live.status !== po.status) throw new Error(nowIs(live.status));

    const requests = await readOpenIssueRequests(transaction, globalProjectId, [...requestIds, live.issueRequestId]);
    const lines = rfqLinesOf(live);
    const kept = new Set(
      supply ? poLineProgress(live, supply, new Set()).filter(isLineUnderWay).map((line) => line.lineId) : [],
    );
    if (supply) {
      // Every other stage comes after Manufacturing Clearance, so its balances as they are now also
      // tell of what was raised since the stages were read.
      const raised = await Promise.all(
        lines
          .filter((line) => !kept.has(line.lineId))
          .map(async ({ lineId }) => {
            const balance = await transaction.get(
              doc(db, "projects", globalProjectId, MC_PO_LINE_BALANCE_COLLECTION, mcPoLineBalanceId(live.id, lineId)),
            );
            const { approvedQty, reservedQty } = balance.data() ?? {};
            return toNumber(approvedQty) > 0 || toNumber(reservedQty) > 0 ? [lineId] : [];
          }),
      );
      for (const lineId of raised.flat()) kept.add(lineId);
    }
    const rfqIds = new Set([...lines.map((line) => line.rfqId), ...poSources(live).rfqs.map((rfq) => rfq.id)]);
    const rfqs = await Promise.all(
      [...rfqIds].map(async (rfqId) => {
        const rfqRef = doc(db, "projects", globalProjectId, RFQ_COLLECTION, rfqId);
        return { rfqId, rfqRef, rfq: (await transaction.get(rfqRef)).data() as Rfq | undefined };
      }),
    );

    const closing: ActionLog = {
      action: PO_REQUEST_LOG[how],
      comment: reason,
      userId: user.id,
      userName: user.name,
      timestamp: Timestamp.now(),
      stepName: "",
    };
    const { status, currentStepIndex, currentStepName } = nextPoIssueState("Reject", 0, []);
    for (const request of requests) {
      transaction.update(request.reference, {
        status,
        currentStepIndex,
        currentStepName,
        assignees: [],
        deadline: null,
        closedWithOrder: how,
        actionLogs: arrayUnion(closing),
      });
    }

    const keptItems = new Set(
      lines.filter((line) => kept.has(line.lineId)).map((line) => rfqItemKey(line.rfqId, line.rfqItemId)),
    );
    for (const { rfqId, rfqRef, rfq } of rfqs) {
      if (!rfq) continue;
      const released = releaseRfqItems(rfq, live.id, (rfqItemId) => keptItems.has(rfqItemKey(rfqId, rfqItemId)));
      if (!released.freed.length) continue;
      transaction.set(
        rfqRef,
        { items: released.items, status: released.status, updatedAt: serverTimestamp() },
        { merge: true },
      );
    }

    if (how === "deleted") {
      transaction.delete(reference);
    } else {
      transaction.update(reference, {
        status: "Cancelled",
        cancelledReason: reason || undefined,
        updatedAt: serverTimestamp(),
      });
    }
    return rfqPartsOf(live, kept);
  });
}

/** What an order gave back, for its log entry: the RFQs and how many of their items. */
const givenBack = (parts: readonly PoRfqPart[]) => ({
  freedRfqItems: parts.filter((part) => part.freed.length).map((part) => `${part.rfqNumber}: ${part.freed.length}`),
  keptRfqItems: parts.filter((part) => part.kept.length).map((part) => `${part.rfqNumber}: ${part.kept.length}`),
});

export async function cancelPo(target: PoTarget, reason: string): Promise<PoRfqPart[]> {
  const cancelledReason = reason.trim();
  const parts = await endOrder(target, "cancelled", cancelledReason);
  log(target, "Mark PO as Cancelled", {
    from: target.po.status,
    to: "Cancelled",
    reason: cancelledReason || undefined,
    ...givenBack(parts),
  });
  return parts;
}

export async function deleteDraftPo(target: PoTarget): Promise<PoRfqPart[]> {
  const parts = await endOrder(target, "deleted", "");
  log(target, "Delete Draft PO", givenBack(parts));
  return parts;
}

/** Keeps the signed order with the order, in place of the one there was. */
export async function uploadSignedPo(target: PoTarget, file: File): Promise<void> {
  const path = signedCopyPath(target.globalProjectId, target.po.id, file.name, Date.now());
  const stored = storageRef(storage, path);
  await uploadBytes(stored, file);
  await changeOrder(target, {
    approvedDocumentUrl: await getDownloadURL(stored),
    approvedDocumentName: file.name,
    approvedDocumentPath: path,
  });
  log(target, target.po.approvedDocumentUrl ? "Replace Signed PO" : "Upload Signed PO", { fileName: file.name });
}
