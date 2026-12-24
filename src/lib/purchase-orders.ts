export const PO_PERMISSION_RESOURCE = "Project Management.Purchase Orders";

export const PO_COLLECTION = "purchaseOrders";

export const PO_STATUSES = ["Draft", "Issued", "Received", "Cancelled"] as const;
export type POStatus = (typeof PO_STATUSES)[number];

export interface PurchaseOrderItem {
  /**
   * Stable identity for this line, minted once when the line is added and never reused.
   *
   * A PO may legitimately list the same material twice — two delivery lots of the same
   * conductor, or one BOQ item split across two rates — so neither `description` nor
   * `boqItemId` identifies a line, and the array index changes the moment a line above it is
   * removed. Anything that accumulates against a line over time (Manufacturing Clearance
   * quantity above all, see `project-management-mc-quantity.ts`) has to key on this.
   *
   * Optional only so a record written before the field existed still parses; read it through
   * `resolvePoLineId`, never directly.
   */
  poLineId?: string;
  description: string;
  unit: string;
  qty: number;
  rate: number;
  amount: number;
  /** Quantity cancelled against this line. Reduces what may ever be cleared or received. */
  cancelledQty?: number;
  rfqItemId?: string;
  sourceRfqId?: string;
  sourceRfqNumber?: string;
  sourceIndentId?: string;
  sourceIndentNumber?: string;
  boqItemId?: string;
  boqQty?: number;
  indentQty?: number;
}

/**
 * Mints a PO line id. Called once per line when the PO is drafted, then persisted with it.
 *
 * `Date.now()` plus the index matches how `workflow-configuration-editor.tsx` mints stable step
 * ids; the random suffix covers two lines added in the same millisecond from different tabs.
 */
export const newPoLineId = (index: number = 0): string =>
  `pol_${Date.now().toString(36)}${index.toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * The identity of a PO line, falling back to its position for records written before
 * `poLineId` existed.
 *
 * The fallback is honest rather than safe: for a legacy line the array position genuinely is
 * its only identity, so reordering such a PO would re-home whatever accumulated against it.
 * That is why `ensurePoLineIds` should stamp real ids on any PO opened for editing.
 */
export const resolvePoLineId = (item: Pick<PurchaseOrderItem, "poLineId">, index: number): string =>
  item.poLineId?.trim() || `idx_${index}`;

/** Stamps ids on any line missing one, leaving existing ids alone. */
export function ensurePoLineIds(items: readonly PurchaseOrderItem[]): PurchaseOrderItem[] {
  return items.map((item, index) =>
    item.poLineId?.trim() ? item : { ...item, poLineId: newPoLineId(index) },
  );
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  poDate: string;
  vendorId: string;
  vendorName: string;
  vendorCode?: string;
  projectMappingId?: string;
  projectManagementProjectName?: string;
  projectId?: string;
  projectName?: string;
  startDate?: string;
  endDate?: string;
  terms?: string;
  approvedDocumentUrl?: string;
  approvedDocumentName?: string;
  approvedDocumentPath?: string;
  items: PurchaseOrderItem[];
  /** The basic value: the items added up, without discount, charges or GST. */
  totalAmount: number;
  status: POStatus;
  sourceRfqIds?: string[];
  sourceRfqNumbers?: string[];
  createdAt?: unknown;
  createdBy?: string;
  createdByName?: string;
  updatedAt?: unknown;
  cancelledReason?: string;
  // This PO's own flow-down terms, checked at issue against the project's client (see
  // computeFlowDownCheck below).
  warrantyMonths?: number;
  ldRatePct?: number;
  ldCapPct?: number;
  performanceSecurityPct?: number;
  // What is agreed beside the rates, under the names a vendor's quote uses. All optional, null or
  // empty when not given; what they come to is worked out by `poValue` and never stored.
  discountAmount?: number | null;
  packingForwardingAmount?: number | null;
  freightAmount?: number | null;
  insuranceAmount?: number | null;
  gstPct?: number | null;
  paymentTerms?: string;
  deliveryTime?: string;
  /** The company's GSTIN the vendor bills to. Empty: the one the project's bills go under. */
  billToGstin?: string;
  /** Where the goods go. Empty: the project's site. */
  deliverTo?: string;
  // Recorded acceptance of a gap found at issue time — commitment-over-BOQ and/or flow-down —
  // rather than the gap being silently absorbed.
  commitmentOverrideReason?: string;
  flowDownOverrideReason?: string;
  issueOverrideBy?: string;
  issueOverrideByName?: string;
  /**
   * The request to issue it that was sent last (`poIssueApprovals`). Kept here because a browser
   * transaction reads documents by id only: with it, "is somebody deciding on this order" is part of
   * the same transaction as the change. Missing on orders sent before 24 December 2026.
   */
  issueRequestId?: string;
  /**
   * The try that last changed this draft from its edit page. A connection can drop after a change
   * was stored and before the answer is back: the next try then finds its own id here, and is done.
   */
  savedEditId?: string;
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

export const generatePoNumber = (poDate: string, docId: string) => {
  const dateCode = poDate.replace(/-/g, "");
  return `PO-${dateCode}-${docId.slice(0, 5).toUpperCase()}`;
};

export const poStatusStyles: Record<POStatus, string> = {
  Draft: "bg-muted text-muted-foreground",
  Issued: "bg-blue-100 text-blue-700",
  Received: "bg-emerald-100 text-emerald-700",
  Cancelled: "bg-red-100 text-red-700",
};

const PO_CLOSED_STATUSES: POStatus[] = ["Received", "Cancelled"];

// A PO is overdue once its planned end date has passed without being received (or cancelled).
export function isPoOverdue(po?: Pick<PurchaseOrder, "endDate" | "status">, today: Date = new Date()): boolean {
  if (!po?.endDate) return false;
  if (PO_CLOSED_STATUSES.includes(po.status)) return false;
  const end = new Date(`${po.endDate}T00:00:00`);
  if (Number.isNaN(end.getTime())) return false;
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return end.getTime() < startOfToday.getTime();
}

/**
 * The back-to-back flow-down check (blueprint §2): every obligation the client imposes on SEL
 * for supplied material must be mirrored in the PO to the vendor, or SEL carries the gap
 * uncovered. For each numeric term, the PO's own commitment to the vendor must be at least as
 * strong as what the client requires of SEL — a lower number (shorter warranty, smaller LD cap,
 * no security) is a real, costed exposure, not a rounding difference.
 */
export interface FlowDownObligation {
  key: string;
  label: string;
  clientValue: string;
  poValue: string;
  status: "ok" | "gap" | "informational";
}

type FlowDownClientTerms = {
  warrantyMonths?: number;
  ldRatePct?: number;
  ldCapPct?: number;
  performanceSecurityPct?: number;
  inspectionRegime?: string;
};

type FlowDownPoTerms = {
  warrantyMonths?: number;
  ldRatePct?: number;
  ldCapPct?: number;
  performanceSecurityPct?: number;
};

export function computeFlowDownCheck(
  client: FlowDownClientTerms | null | undefined,
  po: FlowDownPoTerms,
): FlowDownObligation[] {
  if (!client) return [];
  const obligations: FlowDownObligation[] = [];

  const compareAtLeast = (key: string, label: string, clientValue: number | undefined, poValue: number | undefined, unit: string) => {
    if (clientValue == null) return; // client hasn't configured this term — nothing to check
    obligations.push({
      key,
      label,
      clientValue: `${clientValue}${unit}`,
      poValue: poValue != null ? `${poValue}${unit}` : "Not set",
      status: poValue != null && poValue >= clientValue ? "ok" : "gap",
    });
  };

  compareAtLeast("warrantyMonths", "Warranty", client.warrantyMonths, po.warrantyMonths, " months");
  compareAtLeast("ldRatePct", "LD Rate", client.ldRatePct, po.ldRatePct, "%/week");
  compareAtLeast("ldCapPct", "LD Cap", client.ldCapPct, po.ldCapPct, "%");
  compareAtLeast("performanceSecurityPct", "Performance Security", client.performanceSecurityPct, po.performanceSecurityPct, "%");

  if (client.inspectionRegime) {
    obligations.push({
      key: "inspectionRegime",
      label: "Inspection Regime",
      clientValue: client.inspectionRegime,
      poValue: "Confirm PO terms include this",
      status: "informational",
    });
  }

  return obligations;
}

/** Whether committing `additionalValue` more against a BOQ line (on top of what's already
 * committed via other live POs) would push total commitment above the BOQ value beyond the
 * configured tolerance — the same guard as the indent/survey tolerance checks, applied at the
 * point money actually becomes binding. */
export function isCommitmentOverBoq(
  boqValue: number,
  alreadyCommittedValue: number,
  additionalValue: number,
  tolerancePct: number,
): boolean {
  const allowance = boqValue * (1 + tolerancePct / 100);
  return alreadyCommittedValue + additionalValue > allowance;
}
