"use client";

/**
 * Saves a new purchase order as a draft, with what it changes elsewhere: the RFQ items it takes and
 * the drawings it asks to have reviewed again.
 *
 * All of it is one transaction, so a save that fails leaves nothing behind. The order used to be
 * written first and the RFQs after it: when somebody else had just taken one of the items, the buyer
 * was told the order could not be created although it had been, and pressing Save again made another.
 */

import {
  collection,
  doc,
  serverTimestamp,
  type DocumentReference,
  type Transaction,
} from "firebase/firestore";
import { logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { MDL_COLLECTION } from "@/lib/mdl";
import { checkIndentApproval } from "@/lib/project-management-indent-approval";
import { INDENT_COLLECTION } from "@/lib/project-management-indent-workflow";
import {
  awardRfqItems,
  isRfqOpenForOrders,
  poRfqAwards,
  rfqLineId,
  rfqsOfItems,
  type StoredPoHeader,
} from "@/lib/project-management-po-form";
import { PO_ACTIVITY_MODULE } from "@/lib/project-management-po-workflow";
import { endedIndentsProblem } from "@/lib/project-management-rfq-form";
import {
  PO_COLLECTION,
  ensurePoLineIds,
  generatePoNumber,
  type PurchaseOrderItem,
} from "@/lib/purchase-orders";
import { RFQ_COLLECTION, type Rfq } from "@/lib/rfq";
import type { User } from "@/lib/types";

export interface NewPurchaseOrder {
  mappingId: string;
  projectManagementProjectName: string;
  globalProjectId: string;
  projectName: string;
  vendor: { id: string; vendorName: string; vendorCode?: string };
  header: StoredPoHeader;
  /** The lines, as `buildPoItems` makes them. */
  items: PurchaseOrderItem[];
  /** BOQ items whose approved drawing should be reviewed again. */
  reviewBoqItemIds: string[];
}

export interface SavedPurchaseOrder {
  id: string;
  poNumber: string;
}

/** RFQ items another order took, or that were closed, while this one was being written. */
export class RfqItemsTakenError extends Error {
  /** The lines of this order they are on. */
  readonly lineIds: string[];

  constructor(lineIds: string[]) {
    super(
      lineIds.length === 1
        ? "One of the RFQ items can no longer be ordered."
        : `${lineIds.length} of the RFQ items can no longer be ordered.`,
    );
    this.lineIds = lineIds;
  }
}

/** Indents that were cancelled, turned down, deleted or sent back for correction while the form was open. */
export class IndentsEndedError extends Error {
  readonly indentIds: string[];

  constructor(problem: string, indentIds: string[]) {
    super(problem);
    this.indentIds = indentIds;
  }
}

/** An earlier try did save an order after all, before the changes made since. */
export class PurchaseOrderAlreadySavedError extends Error {
  readonly saved: SavedPurchaseOrder;

  constructor(saved: SavedPurchaseOrder) {
    super(`${saved.poNumber} was saved by an earlier try.`);
    this.saved = saved;
  }
}

const ordersOf = (globalProjectId: string) => collection(db, "projects", globalProjectId, PO_COLLECTION);

export const newPurchaseOrderId = (globalProjectId: string): string => doc(ordersOf(globalProjectId)).id;

/**
 * Throws when items are taken straight from an indent that no longer stands, or is not approved. The
 * form offers lines of approved indents only, whatever Settings › Checks says about RFQs, so this
 * catches one that changed while the form was open. An item that comes through an RFQ is not asked
 * about: whether it may be ordered is for the RFQ to say.
 */
export async function requireOpenIndents(
  transaction: Transaction,
  globalProjectId: string,
  items: ReadonlyArray<Pick<PurchaseOrderItem, "sourceIndentId" | "sourceIndentNumber" | "rfqItemId">>,
): Promise<void> {
  const numbers = new Map(
    items.flatMap((item) =>
      item.sourceIndentId && !item.rfqItemId ? [[item.sourceIndentId, item.sourceIndentNumber || "An indent"]] : [],
    ),
  );
  const indents = await Promise.all(
    [...numbers].map(async ([id, indentNumber]) => {
      const snapshot = await transaction.get(doc(db, "projects", globalProjectId, INDENT_COLLECTION, id));
      const stored = snapshot.data();
      return {
        id,
        indentNumber,
        status: String(stored?.status ?? ""),
        workflowEnrolled: stored?.workflowEnrolled === true,
        exists: snapshot.exists(),
      };
    }),
  );
  const ended = indents.filter((indent) => endedIndentsProblem([indent]));
  if (ended.length) throw new IndentsEndedError(endedIndentsProblem(ended), ended.map((indent) => indent.id));
  const approval = checkIndentApproval("stop", indents);
  if (approval.isStopped) {
    const unapproved = indents.filter((indent) => checkIndentApproval("stop", [indent]).isStopped);
    throw new IndentsEndedError(approval.message, unapproved.map((indent) => indent.id));
  }
}

/** A drawing an order asks to have reviewed again, with what is written on it. */
export interface DrawingToReview {
  reference: DocumentReference;
  remark: string;
}

export const readDrawingsToReview = (
  transaction: Transaction,
  globalProjectId: string,
  boqItemIds: readonly string[],
): Promise<DrawingToReview[]> =>
  Promise.all(
    boqItemIds.map(async (boqItemId) => {
      const reference = doc(db, "projects", globalProjectId, MDL_COLLECTION, boqItemId);
      const snapshot = await transaction.get(reference);
      return { reference, remark: String(snapshot.data()?.remark ?? "") };
    }),
  );

/** `poDate` and `poNumber` go into the drawing's remark, so its reader knows who asks. */
export function askForDrawingReview(
  transaction: Transaction,
  drawings: readonly DrawingToReview[],
  { poNumber, poDate }: { poNumber: string; poDate: string },
): void {
  const note = `Re-review requested via PO ${poNumber} (${poDate}).`;
  for (const { reference, remark } of drawings) {
    transaction.set(
      reference,
      { status: "Pending", remark: remark ? `${remark}\n\n${note}` : note, updatedAt: serverTimestamp() },
      { merge: true },
    );
  }
}

/**
 * `triedIds` are the ids of every earlier try from the same form, `poId` among them when nothing was
 * changed since. A connection can drop after the order was written and before the answer is back, so
 * a later try looks for those first instead of writing a second order.
 */
export async function createPurchaseOrder({
  poId,
  triedIds,
  order,
  user,
}: {
  poId: string;
  triedIds: readonly string[];
  order: NewPurchaseOrder;
  user: Pick<User, "id" | "name" | "email">;
}): Promise<SavedPurchaseOrder> {
  const { globalProjectId, vendor, header } = order;
  const saved: SavedPurchaseOrder = { id: poId, poNumber: generatePoNumber(header.poDate, poId) };
  const awards = poRfqAwards(order.items, vendor);
  const totalAmount = order.items.reduce((sum, item) => sum + item.amount, 0);
  const lookFor = new Set(triedIds);

  await runTransaction(db, async (transaction) => {
    const orders = ordersOf(globalProjectId);
    for (const id of lookFor) {
      const earlier = await transaction.get(doc(orders, id));
      if (!earlier.exists()) continue;
      if (id === poId) return;
      throw new PurchaseOrderAlreadySavedError({ id, poNumber: String(earlier.data().poNumber ?? "The order") });
    }
    // Firestore runs this again by itself when the connection falters, too.
    lookFor.add(poId);

    const rfqs = await Promise.all(
      [...awards].map(async ([rfqId, chosen]) => {
        const reference = doc(db, "projects", globalProjectId, RFQ_COLLECTION, rfqId);
        const snapshot = await transaction.get(reference);
        const rfq = snapshot.exists() ? (snapshot.data() as Rfq) : null;
        const result = rfq && isRfqOpenForOrders(rfq) ? awardRfqItems(rfq, chosen, poId) : null;
        const taken = result ? result.taken : chosen.map((award) => award.rfqItemId);
        return { reference, result, taken: taken.map((rfqItemId) => rfqLineId(rfqId, rfqItemId)) };
      }),
    );
    const taken = rfqs.flatMap((rfq) => rfq.taken);
    if (taken.length) throw new RfqItemsTakenError(taken);

    await requireOpenIndents(transaction, globalProjectId, order.items);
    const drawings = await readDrawingsToReview(transaction, globalProjectId, order.reviewBoqItemIds);

    transaction.set(doc(orders, poId), {
      ...header,
      poNumber: saved.poNumber,
      vendorId: vendor.id,
      vendorName: vendor.vendorName,
      vendorCode: vendor.vendorCode,
      projectMappingId: order.mappingId,
      projectManagementProjectName: order.projectManagementProjectName,
      projectId: globalProjectId,
      projectName: order.projectName,
      // Manufacturing Clearance and every step after it keep their quantities by line id.
      items: ensurePoLineIds(order.items),
      totalAmount,
      status: "Draft",
      // Raised since issuing goes through approval. An order without this mark is older, and the
      // register says so; it is approved like any other once it is sent.
      workflowEnrolled: true,
      ...rfqsOfItems(order.items),
      createdAt: serverTimestamp(),
      createdBy: user.id,
      createdByName: user.name ?? "",
      updatedAt: serverTimestamp(),
    });

    for (const { reference, result } of rfqs) {
      if (!result) continue;
      transaction.set(
        reference,
        { items: result.items, status: result.status, updatedAt: serverTimestamp() },
        { merge: true },
      );
    }

    askForDrawingReview(transaction, drawings, { poNumber: saved.poNumber, poDate: header.poDate });
  });

  void logUserActivity({
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    module: PO_ACTIVITY_MODULE,
    action: "Create PO",
    recordId: saved.id,
    recordRef: saved.poNumber,
    details: {
      poNumber: saved.poNumber,
      project: order.projectManagementProjectName,
      vendor: vendor.vendorName,
      items: order.items.length,
      totalAmount,
    },
  });

  return saved;
}
