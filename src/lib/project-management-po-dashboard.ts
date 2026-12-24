/**
 * What the Purchase Orders dashboard counts. The rules are the register's and the approval stages'
 * own, so a figure and the list it opens agree.
 *
 * Pure (no Firebase, no React) so the counting stays unit-testable. No figure on an order is worked
 * out here: values are the stored `totalAmount`s added up.
 */

import {
  recentMonths,
  type DashboardMonth,
  type DashboardReader,
  type StageLoad,
} from "./project-management-indent-rfq-dashboard.ts";
import { millisOf, poDue, poVendors } from "./project-management-po-register.ts";
import { isDeadRequest, poRequestOrderState } from "./project-management-po-stage.ts";
import {
  canActOnPoIssue,
  isTerminalPoIssueStatus,
  type PoIssueApproval,
} from "./project-management-po-workflow.ts";
import { toNumber, type POStatus, type PurchaseOrder } from "./purchase-orders.ts";

export interface PoDashboard {
  total: number;
  vendors: number;
  byStatus: Record<POStatus, { count: number; value: number }>;
  /** Drafts with a request to be issued still open. */
  draftsInApproval: number;
  /** Issued and received: what everything downstream counts as committed. A draft commits nothing. */
  committedValue: number;
  issuedOverdue: number;
  /** Past the planned end date and neither received nor cancelled, drafts included. */
  overdue: number;
  /** Neither received nor cancelled, without a planned end date: nothing says when they are late. */
  withoutEndDate: number;
  /** Neither received nor cancelled, with a planned end date in this month. */
  dueThisMonth: number;
  /** One sent back for correction waits at the first stage, whose reviewers have to approve it again. */
  approval: StageLoad;
  sentBack: number;
  /** The stages where something waits for the reader, by their place in the workflow. */
  myStages: number[];
  /** Requests still open though their order was cancelled, deleted or issued, and the first one's stage. */
  dead: number;
  deadStage: number;
  /** By PO date. Cancelled orders are counted but add no value. */
  months: DashboardMonth[];
}

function requestLoad(
  requests: readonly PoIssueApproval[],
  orders: ReadonlyMap<string, PurchaseOrder>,
  { stageCount, now, userId }: DashboardReader,
): Pick<PoDashboard, "approval" | "sentBack" | "myStages" | "dead" | "deadStage"> {
  const approval: StageLoad = {
    byStage: Array.from({ length: stageCount }, () => ({ waiting: 0, sentBack: 0 })),
    stranded: 0,
    unassigned: 0,
    pastDeadline: 0,
    mine: 0,
  };
  const myStages = new Set<number>();
  let sentBack = 0;
  let dead = 0;
  let deadStage = -1;

  for (const request of requests) {
    if (isTerminalPoIssueStatus(request.status)) continue;
    const stage = approval.byStage[request.currentStepIndex];
    if (stage && isDeadRequest(poRequestOrderState(request.poId, orders))) {
      dead += 1;
      if (deadStage < 0) deadStage = request.currentStepIndex;
    }
    if (request.status === "Needs Correction") sentBack += 1;
    if (stage) stage.waiting += 1;
    else approval.stranded += 1;
    if (!request.assignees?.length) approval.unassigned += 1;
    else if (canActOnPoIssue(request, userId)) {
      approval.mine += 1;
      if (stage) myStages.add(request.currentStepIndex);
    }
    const due = millisOf(request.deadline);
    if (due && due < now) approval.pastDeadline += 1;
  }
  return { approval, sentBack, myStages: [...myStages].sort((left, right) => left - right), dead, deadStage };
}

export function summarisePurchaseOrders(
  orders: readonly PurchaseOrder[],
  requests: readonly PoIssueApproval[],
  reader: DashboardReader,
): PoDashboard {
  const thisMonth = reader.today.slice(0, 7);
  const inApproval = new Set(
    requests.filter((request) => !isTerminalPoIssueStatus(request.status)).map((request) => request.poId),
  );
  const summary: PoDashboard = {
    total: orders.length,
    vendors: poVendors(orders).length,
    byStatus: {
      Draft: { count: 0, value: 0 },
      Issued: { count: 0, value: 0 },
      Received: { count: 0, value: 0 },
      Cancelled: { count: 0, value: 0 },
    },
    draftsInApproval: 0,
    committedValue: 0,
    issuedOverdue: 0,
    overdue: 0,
    withoutEndDate: 0,
    dueThisMonth: 0,
    ...requestLoad(requests, new Map(orders.map((po) => [po.id, po])), reader),
    months: recentMonths(reader.today),
  };

  for (const po of orders) {
    const value = toNumber(po.totalAmount);
    const standing = summary.byStatus[po.status];
    if (standing) {
      standing.count += 1;
      standing.value += value;
    }
    if (po.status === "Draft" && inApproval.has(po.id)) summary.draftsInApproval += 1;
    if (po.status === "Issued" || po.status === "Received") summary.committedValue += value;

    const due = poDue(po, reader.today);
    if (due.kind === "overdue") {
      summary.overdue += 1;
      if (po.status === "Issued") summary.issuedOverdue += 1;
    } else if (due.kind === "none") {
      summary.withoutEndDate += 1;
    }
    if (due.kind !== "closed" && String(po.endDate ?? "").slice(0, 7) === thisMonth) summary.dueThisMonth += 1;

    const month = summary.months.find((entry) => entry.key === String(po.poDate ?? "").slice(0, 7));
    if (month) {
      month.count += 1;
      if (po.status !== "Cancelled") month.value += value;
    }
  }
  return summary;
}
