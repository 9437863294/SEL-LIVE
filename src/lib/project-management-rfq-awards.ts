"use client";

/**
 * Turning an RFQ award into a purchase order.
 *
 * Two screens do this — the RFQ itself (for RFQs that predate the award approval workflow) and the
 * award approval stage (once the final stage approves) — so it lives here. One implementation means
 * the awarded rates, PO shape and the double-award protection are identical whichever path a PO
 * arrives by.
 *
 * The double-award protection is the important part: markRfqItemsAwarded re-reads the RFQ inside a
 * transaction and refuses any item that already carries a `poId`. Awarding is therefore safe
 * against an award made from the PO form's "RFQ quotes" source at the same moment, and against an
 * approval being actioned twice.
 */

import { collection, doc, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { todayIso } from "@/lib/iso-date";
import type { PoQuotedTerms } from "@/lib/project-management-po-commercial";
import {
  PO_COLLECTION,
  generatePoNumber,
  newPoLineId,
  type PurchaseOrderItem,
} from "@/lib/purchase-orders";
import { markRfqItemsAwarded, type RfqAwardEntry } from "@/lib/rfq";

/**
 * One vendor's slice of an award, with rates and terms already resolved.
 *
 * They are carried here rather than re-read from the quote at PO time so that what a reviewer
 * approved is what gets ordered — a vendor revising their quote after submission can't silently
 * change the price on an approved award.
 */
export interface AwardGroup {
  vendorId: string;
  vendorName: string;
  items: Array<{
    rfqItemId: string;
    description: string;
    unit: string;
    qty: number;
    rate: number;
    amount: number;
    sourceIndentId: string;
    sourceIndentNumber: string;
    boqItemId: string;
  }>;
  /** The discount, charges, GST, payment terms and delivery time of the quote, as far as these items
   * carry them. The items' own total leaves them out. */
  terms?: PoQuotedTerms;
}

export interface AwardOrderParams {
  globalProjectId: string;
  /** `projectManagementProjects` document id. */
  projectMappingId: string;
  projectManagementProjectName: string;
  globalProjectName: string;
  rfq: { id: string; rfqNumber: string; rfqDate: string };
  group: AwardGroup;
  /** Whoever made the award final. */
  actor: { id: string; name: string };
}

export interface AwardOrder {
  poId: string;
  poNumber: string;
}

/**
 * Creates one vendor's draft purchase order and marks its RFQ items awarded, in one transaction. The
 * order used to be written first: when somebody else had just taken one of the items the award was
 * refused, but the draft order stayed behind.
 */
export async function createPurchaseOrderForAward({
  globalProjectId,
  projectMappingId,
  projectManagementProjectName,
  globalProjectName,
  rfq,
  group,
  actor,
}: AwardOrderParams): Promise<AwardOrder> {
  const poItems: PurchaseOrderItem[] = group.items.map((item, index) => ({
    // Minted here and never regenerated — Manufacturing Clearance accumulates against this id,
    // and the same material can appear on a PO twice.
    poLineId: newPoLineId(index),
    description: item.description,
    unit: item.unit,
    qty: item.qty,
    rate: item.rate,
    amount: item.amount,
    rfqItemId: item.rfqItemId,
    sourceRfqId: rfq.id,
    sourceRfqNumber: rfq.rfqNumber,
    sourceIndentId: item.sourceIndentId,
    sourceIndentNumber: item.sourceIndentNumber,
    boqItemId: item.boqItemId,
    indentQty: item.qty,
  }));
  const awards: RfqAwardEntry[] = group.items.map((item) => ({
    rfqItemId: item.rfqItemId,
    awardedVendorId: group.vendorId,
    awardedVendorName: group.vendorName,
    awardedRate: item.rate,
    awardedAmount: item.amount,
  }));

  const poRef = doc(collection(db, "projects", globalProjectId, PO_COLLECTION));
  const poDate = todayIso();
  const poNumber = generatePoNumber(poDate, poRef.id);
  await markRfqItemsAwarded(db, globalProjectId, rfq.id, poRef.id, awards, (transaction) => {
    transaction.set(poRef, {
      poNumber,
      poDate,
      vendorId: group.vendorId,
      vendorName: group.vendorName,
      projectMappingId,
      projectManagementProjectName,
      projectId: globalProjectId,
      projectName: globalProjectName,
      items: poItems,
      // The items alone, as on every order; `poValue` works out what is paid from the terms.
      totalAmount: poItems.reduce((sum, item) => sum + item.amount, 0),
      ...group.terms,
      status: "Draft",
      // POs born from an approved award are still subject to issue approval — awarding decides
      // who supplies at what rate, issuing commits the order.
      workflowEnrolled: true,
      sourceRfqIds: [rfq.id],
      sourceRfqNumbers: [rfq.rfqNumber],
      createdAt: serverTimestamp(),
      createdBy: actor.id,
      createdByName: actor.name,
      updatedAt: serverTimestamp(),
    });
  });
  return { poId: poRef.id, poNumber };
}
