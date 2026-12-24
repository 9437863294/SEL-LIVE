/**
 * What a purchase order gives back when it is cancelled or deleted, or when lines are taken off its
 * draft: the RFQ items it holds, which can then be ordered again. An item something was already
 * cleared for stays with its order, or the same material would be ordered twice.
 *
 * Pure (no Firebase, no React) so the rules stay unit-testable.
 */

import { PO_SUPPLY_STAGES, type PoLineProgress } from "./project-management-po-progress.ts";
import { poSources } from "./project-management-po-record.ts";
import { resolvePoLineId, type PurchaseOrder } from "./purchase-orders.ts";
import { rfqStatusByItems, type RfqItem, type RfqStatus } from "./rfq.ts";

const tidy = (value: unknown): string => String(value ?? "").trim();

type OrderSources = Pick<PurchaseOrder, "items" | "sourceRfqIds" | "sourceRfqNumbers">;

/** A line of an order that came from an RFQ. */
export interface PoRfqLine {
  lineId: string;
  rfqId: string;
  rfqItemId: string;
  description: string;
}

export function rfqLinesOf(po: OrderSources): PoRfqLine[] {
  // The first orders made by awarding an RFQ name it on the order only, not on each line.
  const only = po.sourceRfqIds?.length === 1 ? tidy(po.sourceRfqIds[0]) : "";
  return (po.items ?? []).flatMap((item, index) => {
    const rfqId = tidy(item.sourceRfqId) || only;
    const rfqItemId = tidy(item.rfqItemId);
    if (!rfqId || !rfqItemId) return [];
    const description = tidy(item.description) || "Item without a description";
    return [{ lineId: resolvePoLineId(item, index), rfqId, rfqItemId, description }];
  });
}

/** One name for an RFQ item over the whole project. */
export const rfqItemKey = (rfqId: string, rfqItemId: string): string => `${rfqId} ${rfqItemId}`;

/**
 * Whether the item of this line has to stay with its order: something has passed a stage, or was
 * raised there and waits for a decision, which can still be approved after the order is cancelled.
 */
export const isLineUnderWay = (line: Pick<PoLineProgress, "stages">): boolean =>
  PO_SUPPLY_STAGES.some(({ key }) => {
    const stage = line.stages[key];
    return stage.share > 0 || stage.passedQty > 0 || stage.waitingQty > 0;
  });

/** What one RFQ gets back, by the description of the lines. */
export interface PoRfqPart {
  rfqId: string;
  rfqNumber: string;
  freed: string[];
  /** Work on them has begun, so they stay marked as ordered. */
  kept: string[];
}

export function rfqPartsOf(po: OrderSources, keptLineIds: ReadonlySet<string>): PoRfqPart[] {
  const numbers = new Map(poSources(po).rfqs.map((rfq) => [rfq.id, rfq.number]));
  const parts = new Map<string, PoRfqPart>();
  for (const line of rfqLinesOf(po)) {
    const part = parts.get(line.rfqId) ?? {
      rfqId: line.rfqId,
      rfqNumber: numbers.get(line.rfqId) ?? "RFQ",
      freed: [],
      kept: [],
    };
    (keptLineIds.has(line.lineId) ? part.kept : part.freed).push(line.description);
    parts.set(line.rfqId, part);
  }
  return [...parts.values()];
}

const AWARD_FIELDS = ["awardedVendorId", "awardedVendorName", "awardedRate", "awardedAmount", "poId"] as const;

/**
 * An RFQ once an order lets go of its items. Everything said about their award is cleared, so they
 * can be awarded again like any other; `isKept` names the ones (by `rfqItemId`) that stay.
 */
export function releaseRfqItems(
  rfq: { items?: RfqItem[]; status: RfqStatus },
  poId: string,
  isKept: (rfqItemId: string) => boolean,
): { items: RfqItem[]; status: RfqStatus; freed: string[] } {
  const freed: string[] = [];
  const items = (rfq.items ?? []).map((item) => {
    if (item.poId !== poId || isKept(item.rfqItemId)) return item;
    const open = { ...item };
    for (const field of AWARD_FIELDS) delete open[field];
    freed.push(item.rfqItemId);
    return open;
  });
  return { items, status: rfqStatusByItems(items, rfq.status), freed };
}
