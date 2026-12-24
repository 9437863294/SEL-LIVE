import { type Firestore, type Transaction, doc, serverTimestamp } from "firebase/firestore";
import { runTransaction } from "./firestore-safe-writes.ts";
import { isRfqEnded } from "./project-management-rfq-closing.ts";

export const RFQ_PERMISSION_RESOURCE = "Project Management.RFQ";

export const RFQ_COLLECTION = "rfqs";
export const RFQ_QUOTES_SUBCOLLECTION = "quotes";

export const RFQ_STATUSES = [
  "Draft",
  "Sent",
  "Partially Awarded",
  "Awarded",
  "Closed",
  "Cancelled",
] as const;
export type RfqStatus = (typeof RFQ_STATUSES)[number];

/** Whether somebody ended the RFQ; the rule sits with the others about closing. */
export { isRfqEnded };

export interface RfqItem {
  rfqItemId: string;
  sourceIndentId: string;
  sourceIndentNumber: string;
  /** The line of that indent, by its `lineId`. Missing on older RFQs and on indents without line ids. */
  sourceLineId?: string;
  /** Empty on a non-BOQ item (`nonBoq`), an indent line the BOQ does not list. */
  boqItemId: string;
  nonBoq?: boolean;
  boqSlNo: string;
  description: string;
  unit: string;
  qty: number;
  awardedVendorId?: string;
  awardedVendorName?: string;
  awardedRate?: number;
  awardedAmount?: number;
  poId?: string;
}

export interface Rfq {
  id: string;
  rfqNumber: string;
  rfqDate: string;
  dueDate?: string;
  projectMappingId: string;
  projectManagementProjectName: string;
  globalProjectId: string;
  globalProjectName: string;
  items: RfqItem[];
  vendorIds: string[];
  vendorNames: string[];
  remarks?: string;
  status: RfqStatus;
  createdAt?: unknown;
  createdBy?: string;
  createdByName?: string;
  updatedAt?: unknown;
  /** Written when it is closed: why, when and by whom, and the status it had until then. */
  closedReason?: string;
  closedAt?: unknown;
  closedBy?: string;
  closedByName?: string;
  closedFromStatus?: RfqStatus;
}

export interface RfqQuoteItem {
  rfqItemId: string;
  rate: number;
  amount: number;
}

export const RFQ_QUOTE_STATUSES = ["Pending", "Received"] as const;
export type RfqQuoteStatus = (typeof RFQ_QUOTE_STATUSES)[number];

export interface RfqQuote {
  id: string;
  vendorId: string;
  vendorName: string;
  status: RfqQuoteStatus;
  submittedDate?: string;
  paymentTerms?: string;
  deliveryTime?: string;
  validityDate?: string;
  remarks?: string;
  items: RfqQuoteItem[];
  totalAmount: number;
  // Landed-cost normalisation — captured at quote level (freight/P&F/insurance are typically
  // quoted as one lump sum for the whole RFQ, not per line). GST is tracked separately and
  // excluded from the comparable cost, since it's a creditable input tax, not a real cost
  // difference between vendors — see computeLandedCost/computeCashOutflow below.
  discountAmount?: number;
  packingForwardingAmount?: number;
  freightAmount?: number;
  insuranceAmount?: number;
  gstPct?: number;
  landedCost?: number;
  cashOutflowInclGst?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

/** Basic quoted total, adjusted for discount and the lump-sum landed-cost components, giving one
 * comparable figure across vendors regardless of how each one broke down their pricing. */
export function computeLandedCost(quote: {
  totalAmount: number;
  discountAmount?: number;
  packingForwardingAmount?: number;
  freightAmount?: number;
  insuranceAmount?: number;
}): number {
  return Math.max(
    0,
    quote.totalAmount -
      (quote.discountAmount ?? 0) +
      (quote.packingForwardingAmount ?? 0) +
      (quote.freightAmount ?? 0) +
      (quote.insuranceAmount ?? 0),
  );
}

/** GST is excluded from the comparable landed cost (input credit is available) but shown
 * separately as the actual cash that will leave the business — comparing GST-inclusive prices
 * across vendors registered under different GST treatments is a common, expensive error. */
export function computeCashOutflow(landedCost: number, gstPct: number): number {
  return landedCost * (1 + gstPct / 100);
}

/** Re-exported from `quantity-format.ts`, which holds the one implementation. */
export { toNumber } from "./quantity-format.ts";

export const formatCurrency = (value: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);

export { formatQuantity } from "./quantity-format.ts";

export const formatDate = (value?: string) => {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

export const generateRfqNumber = (rfqDate: string, docId: string) =>
  `RFQ-${rfqDate.replace(/-/g, "")}-${docId.slice(0, 5).toUpperCase()}`;

export const rfqStatusStyles: Record<RfqStatus, string> = {
  Draft: "bg-muted text-muted-foreground",
  Sent: "bg-blue-100 text-blue-700",
  "Partially Awarded": "bg-amber-100 text-amber-700",
  Awarded: "bg-emerald-100 text-emerald-700",
  Closed: "bg-slate-200 text-slate-700",
  Cancelled: "bg-red-100 text-red-700",
};

export interface RfqAwardEntry {
  rfqItemId: string;
  awardedVendorId: string;
  awardedVendorName: string;
  awardedRate: number;
  awardedAmount: number;
}

/** Where an RFQ stands by how many of its items are awarded. One that was ended stays ended. */
export function rfqStatusByItems(
  items: ReadonlyArray<Pick<RfqItem, "awardedVendorId">>,
  current: RfqStatus,
): RfqStatus {
  if (isRfqEnded(current)) return current;
  const awarded = items.filter((item) => item.awardedVendorId).length;
  if (awarded > 0) return awarded === items.length ? "Awarded" : "Partially Awarded";
  return current === "Draft" ? "Draft" : "Sent";
}

/**
 * Atomically marks RFQ items as awarded to a purchase order, re-reading the RFQ inside a
 * transaction and refusing to proceed if any target item was already awarded (`poId` already
 * set) — by anyone, including a moment ago. There are two independent places a PO can be
 * generated from an RFQ: an award made here, and the PO form's "RFQ quotes" source, which follows
 * the same rule in a transaction of its own (`awardRfqItems`). So the same item can never end up
 * double-awarded into two purchase orders, which the two call sites' own initial
 * (non-transactional) reads can't fully rule out on their own.
 *
 * `writeOrder` writes that purchase order in the same transaction, once the items are known to be
 * free: an award that is refused leaves no order behind.
 */
export async function markRfqItemsAwarded(
  db: Firestore,
  globalProjectId: string,
  rfqId: string,
  poId: string,
  awards: RfqAwardEntry[],
  writeOrder?: (transaction: Transaction) => void,
): Promise<RfqStatus> {
  const rfqRef = doc(db, "projects", globalProjectId, RFQ_COLLECTION, rfqId);
  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(rfqRef);
    if (!snapshot.exists()) throw new Error("RFQ not found");
    const rfq = snapshot.data() as Rfq;
    if (isRfqEnded(rfq.status)) {
      throw new Error(`This RFQ was ${rfq.status.toLowerCase()}. Nothing can be awarded from it.`);
    }

    const awardByItemId = new Map(awards.map((award) => [award.rfqItemId, award]));
    const alreadyAwarded = rfq.items.filter((item) => awardByItemId.has(item.rfqItemId) && item.poId);
    if (alreadyAwarded.length) {
      throw new Error(
        alreadyAwarded.length === 1
          ? "One of these items is already on another purchase order."
          : `${alreadyAwarded.length} of these items are already on another purchase order.`,
      );
    }

    const updatedItems = rfq.items.map((item) => {
      const award = awardByItemId.get(item.rfqItemId);
      if (!award) return item;
      return { ...item, ...award, poId };
    });
    const nextStatus = rfqStatusByItems(updatedItems, rfq.status);

    writeOrder?.(transaction);
    transaction.set(rfqRef, { items: updatedItems, status: nextStatus, updatedAt: serverTimestamp() }, { merge: true });
    return nextStatus;
  });
}
