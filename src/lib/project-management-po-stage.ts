/**
 * What an issue-approval stage shows of the requests waiting at it: whether the order behind each one
 * can still be issued, what a search looks at, and in which order they are listed.
 *
 * Pure (no Firebase, no React) so these rules stay unit-testable. Who may act, and what an action
 * does to the request and its order, is in project-management-po-workflow.ts.
 */

import { millisOf } from "./project-management-po-register.ts";
import {
  mustBeSentAgain,
  openIssueActions,
  type PoIssueAction,
  type PoIssueApproval,
} from "./project-management-po-workflow.ts";
import { byDeadline } from "./project-management-supply-deadline.ts";
import { toNumber, type PurchaseOrder } from "./purchase-orders.ts";

/**
 * Where the order of an open request stands. Cancelling or deleting an order closes its request, but
 * did not before 24 December 2026, so a reviewer can still be asked about an order that is no longer
 * waiting for anything. `unread` when the orders could not be read: then nobody can say.
 */
export type PoRequestOrderState = "draft" | "issued" | "cancelled" | "deleted" | "unread";

export function poRequestOrderState(
  poId: string,
  orders: ReadonlyMap<string, Pick<PurchaseOrder, "status">> | null,
): PoRequestOrderState {
  if (!orders) return "unread";
  const order = orders.get(poId);
  if (!order) return "deleted";
  if (order.status === "Draft") return "draft";
  return order.status === "Cancelled" ? "cancelled" : "issued";
}

/** There is nothing left to approve: the request can only be closed. */
export const isDeadRequest = (state: PoRequestOrderState): boolean =>
  state === "issued" || state === "cancelled" || state === "deleted";

const DEAD_REQUEST: Record<"issued" | "cancelled" | "deleted", string> = {
  issued: "This order is issued already, so there is nothing left to approve.",
  cancelled: "This order was cancelled after it was sent for approval, so there is nothing left to issue.",
  deleted: "This order was deleted after it was sent for approval, so there is nothing left to issue.",
};

type RequestStand = Pick<PoIssueApproval, "status" | "orderChangedAt">;

/** Why a request cannot be approved now; empty for one that can. */
export function requestNote(request: RequestStand, state: PoRequestOrderState, canReject: boolean): string {
  if (state === "draft" || state === "unread") {
    return mustBeSentAgain(request)
      ? "This order was changed after it was sent back. It can be approved once the buyer has sent it again."
      : "";
  }
  return `${DEAD_REQUEST[state]}${canReject ? " Reject the request to close it." : ""}`;
}

/** The actions worth offering: a dead request can only be rejected, where the stage allows that. */
export function actionsForRequest<Action extends { name: PoIssueAction }>(
  request: RequestStand,
  state: PoRequestOrderState,
  actions: readonly Action[],
): readonly Action[] {
  if (!isDeadRequest(state)) return openIssueActions(request, actions);
  const reject = actions.filter((action) => action.name === "Reject");
  return reject.length ? reject : actions;
}

/** Order number, vendor, buyer, exceptions and the order's items. Search words may come in any order. */
export function matchesPoRequest(
  request: PoIssueApproval,
  order: Pick<PurchaseOrder, "items"> | undefined,
  search: string,
): boolean {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [
    request.poNumber,
    request.vendorName,
    request.requestedByName,
    ...(request.exceptions ?? []).map((exception) => exception.label),
    ...(order?.items ?? []).map((item) => item.description),
  ]
    .join(" ")
    .toLowerCase();
  return words.every((word) => text.includes(word));
}

export const PO_REQUEST_SORTS = [
  { value: "due", label: "Due first" },
  { value: "oldest", label: "Sent first" },
  { value: "value", label: "Highest value" },
] as const;

export type PoRequestSort = (typeof PO_REQUEST_SORTS)[number]["value"];

export const comparePoRequests: Record<
  PoRequestSort,
  (left: PoIssueApproval, right: PoIssueApproval) => number
> = {
  due: byDeadline,
  oldest: (left, right) => millisOf(left.createdAt) - millisOf(right.createdAt),
  value: (left, right) => toNumber(right.totalAmount) - toNumber(left.totalAmount),
};
