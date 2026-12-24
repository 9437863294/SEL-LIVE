"use client";

/**
 * Stores a change to a draft purchase order, made on its edit page, with everything it does
 * elsewhere: the RFQ items the order lets go of or takes on, the request a reviewer sent back, and
 * the drawings it asks to have reviewed again. One transaction, so none of it is stored alone.
 *
 * Refused when somebody else changed the order after it was opened: a change made to other figures
 * than the ones stored would undo theirs without anybody seeing it.
 */

import { collection, doc, deleteField, getDocsFromServer, serverTimestamp } from "firebase/firestore";
import { diffFields, logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import {
  RfqItemsTakenError,
  askForDrawingReview,
  readDrawingsToReview,
  requireOpenIndents,
} from "@/lib/project-management-po-create";
import { editedPoItems, poLineChanges, poRfqMoves } from "@/lib/project-management-po-edit";
import { openIssueRequestIds, readOpenIssueRequests } from "@/lib/project-management-po-entries";
import {
  awardRfqItems,
  isRfqOpenForOrders,
  linesOverIndent,
  orderedFromIndents,
  rfqLineId,
  rfqsOfItems,
  type PoFormLine,
  type StoredPoHeader,
} from "@/lib/project-management-po-form";
import { isSameRevision } from "@/lib/project-management-po-record";
import { releaseRfqItems } from "@/lib/project-management-po-release";
import { PO_ACTIVITY_MODULE } from "@/lib/project-management-po-workflow";
import { PO_COLLECTION, type PurchaseOrder } from "@/lib/purchase-orders";
import { RFQ_COLLECTION, type Rfq } from "@/lib/rfq";
import type { User } from "@/lib/types";

export interface PurchaseOrderEdit {
  globalProjectId: string;
  /** For the activity log. */
  projectName: string;
  /** The order as it was opened, with an id on every line. */
  po: PurchaseOrder;
  vendor: { id: string; vendorName: string; vendorCode?: string };
  /** What of the header was changed. */
  header: Partial<StoredPoHeader>;
  lines: readonly PoFormLine[];
  boqQty: ReadonlyMap<string, number>;
  /** BOQ items whose approved drawing should be reviewed again. */
  reviewBoqItemIds: string[];
}

/** Other orders took more of an indent line since the page was opened than this change leaves room for. */
export class IndentTakenError extends Error {
  /** The lines it is on. */
  readonly lineIds: string[];

  constructor(lineIds: string[]) {
    super(
      `More of ${lineIds.length === 1 ? "an indent line" : `${lineIds.length} indent lines`} was put on other orders meanwhile.`,
    );
    this.lineIds = lineIds;
  }
}

/** Throws unless the indents still have what the lines take of them. */
async function checkIndents({ globalProjectId, po, lines }: PurchaseOrderEdit): Promise<void> {
  if (!lines.some((line) => line.source === "indent")) return;
  const answer = await getDocsFromServer(collection(db, "projects", globalProjectId, PO_COLLECTION));
  const others = answer.docs.filter((entry) => entry.id !== po.id).map((entry) => entry.data() as PurchaseOrder);
  const over = linesOverIndent(lines, orderedFromIndents(others), orderedFromIndents([po]));
  if (over.size) throw new IndentTakenError([...over.keys()]);
}

/**
 * `editId` names this try and `triedIds` the earlier ones from the same page. A connection can drop
 * after the change was stored and before the answer is back; the next try then finds it was done.
 */
export async function updatePurchaseOrder({
  editId,
  triedIds,
  edit,
  user,
}: {
  editId: string;
  triedIds: readonly string[];
  edit: PurchaseOrderEdit;
  user: Pick<User, "id" | "name" | "email">;
}): Promise<void> {
  const { globalProjectId, po, vendor, header } = edit;
  const items = editedPoItems(po, edit.lines, edit.boqQty);
  const moves = poRfqMoves(po, items, vendor);
  const totalAmount = items.reduce((sum, item) => sum + item.amount, 0);
  const orderRef = doc(db, "projects", globalProjectId, PO_COLLECTION, po.id);
  const [requestIds] = await Promise.all([openIssueRequestIds(globalProjectId, po.id), checkIndents(edit)]);

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(orderRef);
    if (!snapshot.exists()) throw new Error("This purchase order no longer exists. It was deleted meanwhile.");
    const live = snapshot.data() as PurchaseOrder;
    if (live.savedEditId === editId) return;
    if (live.status !== "Draft") {
      throw new Error(`This order is ${String(live.status).toLowerCase()} now, so it can no longer be changed.`);
    }
    if (!isSameRevision(po, live)) {
      throw new Error(
        live.savedEditId && triedIds.includes(live.savedEditId)
          ? "An earlier try did save this order, without your last changes. Open it again to make them."
          : "Somebody else changed this order after you opened it. Look at it in another tab, then open it again to change it.",
      );
    }

    const requests = await readOpenIssueRequests(transaction, globalProjectId, [...requestIds, live.issueRequestId]);
    if (requests.some(({ request }) => request.status !== "Needs Correction")) {
      throw new Error("This order was sent for approval meanwhile. It can be changed again if the reviewer sends it back.");
    }

    const rfqs = await Promise.all(
      moves.map(async ({ rfqId, released, awards }) => {
        const reference = doc(db, "projects", globalProjectId, RFQ_COLLECTION, rfqId);
        const stored = (await transaction.get(reference)).data() as Rfq | undefined;
        if (!stored) return { reference, result: null, taken: awards.map((award) => rfqLineId(rfqId, award.rfqItemId)) };
        const freed = releaseRfqItems(stored, po.id, (rfqItemId) => !released.has(rfqItemId));
        const result = awardRfqItems(freed, awards, po.id);
        const taken = isRfqOpenForOrders(stored) ? result.taken : awards.map((award) => award.rfqItemId);
        return { reference, result, taken: taken.map((rfqItemId) => rfqLineId(rfqId, rfqItemId)) };
      }),
    );
    const taken = rfqs.flatMap((rfq) => rfq.taken);
    if (taken.length) throw new RfqItemsTakenError(taken);

    // What the order held already stays, whatever became of its indent; nothing is added from one.
    const held = new Set((po.items ?? []).map((item) => item.poLineId));
    await requireOpenIndents(transaction, globalProjectId, items.filter((item) => !held.has(item.poLineId)));
    const drawings = await readDrawingsToReview(transaction, globalProjectId, edit.reviewBoqItemIds);

    transaction.update(orderRef, {
      ...header,
      ...(vendor.id === po.vendorId
        ? {}
        : { vendorId: vendor.id, vendorName: vendor.vendorName, vendorCode: vendor.vendorCode || deleteField() }),
      items,
      totalAmount,
      ...rfqsOfItems(items),
      savedEditId: editId,
      updatedAt: serverTimestamp(),
    });
    for (const { reference } of requests) transaction.update(reference, { orderChangedAt: serverTimestamp() });
    for (const { reference, result } of rfqs) {
      if (!result) continue;
      transaction.set(
        reference,
        { items: result.items, status: result.status, updatedAt: serverTimestamp() },
        { merge: true },
      );
    }
    askForDrawingReview(transaction, drawings, { poNumber: po.poNumber, poDate: header.poDate ?? po.poDate });
  });

  void logUserActivity({
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    module: PO_ACTIVITY_MODULE,
    action: "Edit PO",
    recordId: po.id,
    recordRef: po.poNumber,
    details: {
      poNumber: po.poNumber,
      project: edit.projectName,
      changes: {
        ...diffFields(po, { ...header, vendorName: vendor.vendorName, totalAmount }),
        ...poLineChanges(po.items ?? [], items),
      },
    },
  });
}
