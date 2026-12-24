/**
 * Cancelling an indent, or deleting a draft: when it may be done, and what stands in the way.
 *
 * An indent somebody is buying for cannot just go: vendors would be quoting, or delivering, for an
 * indent that says the material is not needed. So an RFQ holds it while one of its lines is still
 * open there, and a purchase order holds it until that order is cancelled itself.
 *
 * Pure (no Firebase, no React) so the rules stay unit-testable.
 */

import { namesInWords } from "./project-management-indent-approval.ts";
import { isRfqEnded } from "./project-management-rfq-closing.ts";
import type { RfqStatus } from "./rfq.ts";

/** Anything but an indent that has ended already. An approved one gives its BOQ quantity back. */
export const canCancelIndent = (status: string): boolean => status !== "Rejected" && status !== "Cancelled";

export interface IndentHold {
  kind: "rfq" | "order";
  id: string;
  number: string;
  status: string;
}

/** The fields of an RFQ or a purchase order document that are read here. */
export interface IndentBuyer {
  id: string;
  status?: unknown;
  rfqNumber?: unknown;
  poNumber?: unknown;
  items?: unknown;
}

const linesFor = (indentId: string, { items }: IndentBuyer): Array<{ poId?: unknown }> =>
  (Array.isArray(items) ? items : []).filter((item) => item?.sourceIndentId === indentId);

/**
 * The RFQs and purchase orders that hold an indent. A line that went from an RFQ to an order is held
 * by the order: an RFQ holds only what is still to be ordered from it.
 */
export function indentHolds(
  indentId: string,
  rfqs: readonly IndentBuyer[],
  orders: readonly IndentBuyer[],
): IndentHold[] {
  // An order raised from an RFQ is known by the RFQ's line too, should its own line not name the indent.
  const orderedIds = new Set(rfqs.flatMap((rfq) => linesFor(indentId, rfq).map((line) => line.poId)));
  return [
    ...rfqs
      .filter(
        (rfq) => !isRfqEnded(rfq.status as RfqStatus) && linesFor(indentId, rfq).some((line) => !line.poId),
      )
      .map((rfq) => ({
        kind: "rfq" as const,
        id: rfq.id,
        number: String(rfq.rfqNumber || rfq.id),
        status: String(rfq.status ?? ""),
      })),
    ...orders
      .filter(
        (order) =>
          order.status !== "Cancelled" && (orderedIds.has(order.id) || linesFor(indentId, order).length > 0),
      )
      .map((order) => ({
        kind: "order" as const,
        id: order.id,
        number: String(order.poNumber || order.id),
        status: String(order.status ?? ""),
      })),
  ];
}

/** RFQ numbers begin with "RFQ" themselves. */
const nameOf = ({ kind, number }: IndentHold): string => {
  if (kind === "order") return `purchase order ${number}`;
  return /^rfq/i.test(number) ? number : `RFQ ${number}`;
};

/** "RFQ-1 and purchase order PO-7": who holds it, for a sentence. */
export const holdsText = (holds: readonly IndentHold[]): string => namesInWords(holds.map(nameOf));

/** The indent was not cancelled or deleted because something still buys for it. */
export class IndentHeldError extends Error {
  readonly holds: readonly IndentHold[];

  constructor(holds: readonly IndentHold[]) {
    super(`This indent is on ${holdsText(holds)}, so it stays as it is until that is closed or cancelled.`);
    this.holds = holds;
  }
}
