/**
 * Ending an RFQ: when that can be done, what it becomes, and what stands in the way.
 *
 * An RFQ that nothing came of is cancelled; one that was awarded in part is closed for the rest. In
 * both cases its items without a purchase order are free to go on another RFQ, and nothing more can
 * be quoted, awarded or ordered on it.
 *
 * Pure (no Firebase, no React) so these rules stay unit-testable.
 */

import type { RfqAwardApproval } from "./project-management-rfq-workflow.ts";
import type { Rfq, RfqItem, RfqStatus } from "./rfq.ts";

/** Somebody ended the RFQ: nothing more is awarded from it, and its open items are free again. */
export const isRfqEnded = (status: RfqStatus | undefined): boolean => status === "Closed" || status === "Cancelled";

/** Items that could still be ordered from it. */
export const itemsWithoutOrder = <Item extends Pick<RfqItem, "poId">>(items: readonly Item[]): Item[] =>
  items.filter((item) => !item.poId);

/** Not ended yet, and not finished either: one whose every item is on an order has nothing left to end. */
export const canCloseRfq = ({ status, items }: Pick<Rfq, "status" | "items">): boolean =>
  !isRfqEnded(status) && (items.length === 0 || itemsWithoutOrder(items).length > 0);

/** What closing makes of an RFQ with these items. */
export const closedRfqStatus = (
  items: ReadonlyArray<Pick<RfqItem, "awardedVendorId">>,
): Extract<RfqStatus, "Closed" | "Cancelled"> =>
  items.some((item) => item.awardedVendorId) ? "Closed" : "Cancelled";

/** Whether its vendors were ever asked: one that was ended as a draft never went out. */
export const wentToVendors = ({ status, closedFromStatus }: Pick<Rfq, "status" | "closedFromStatus">): boolean =>
  (isRfqEnded(status) ? closedFromStatus : status) !== "Draft";

/**
 * Why something cannot be done on an RFQ that has ended, or that was deleted (`null`): "This RFQ was
 * closed, so no quote can be entered on it any more." Empty while it is open.
 */
export function endedRfqProblem(status: unknown, consequence: string): string {
  if (status === null) return `This RFQ no longer exists, so ${consequence}.`;
  return isRfqEnded(status as RfqStatus | undefined)
    ? `This RFQ was ${String(status).toLowerCase()}, so ${consequence}.`
    : "";
}

/** An award on the RFQ is still being decided, so the RFQ was not closed. */
export class RfqAwardWaitingError extends Error {
  readonly awards: readonly RfqAwardApproval[];

  constructor(awards: readonly RfqAwardApproval[]) {
    const names = awards.map((award) => `${award.vendorName} at ${award.currentStepName || "review"}`);
    super(`An award is waiting for approval (${names.join("; ")}), so the RFQ stays open until that is decided.`);
    this.awards = awards;
  }
}
