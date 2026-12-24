/**
 * What a purchase order's own page works out from what it has read: the BOQ behind its lines, what
 * the project has committed against each BOQ item, the exceptions that go with a request to issue
 * it, and where its approval stands.
 *
 * Pure (no Firebase, no React) so the rules stay unit-testable. The commitment check is the one the
 * page has always made, line for line.
 */

import { PO_SUPPLY_STAGES, type PoLineProgress, type PoStageKey } from "./project-management-po-progress.ts";
import { millisOf } from "./project-management-po-register.ts";
import {
  openIssueRequestForPo,
  type PoIssueApproval,
  type PoIssueException,
} from "./project-management-po-workflow.ts";
import {
  formatCurrency,
  isCommitmentOverBoq,
  resolvePoLineId,
  toNumber,
  type FlowDownObligation,
  type PurchaseOrder,
} from "./purchase-orders.ts";
import { isInspectionRequired } from "./supply-gates.ts";

const tidy = (value: unknown): string => String(value ?? "").trim();

/* ── the BOQ behind the lines ───────────────────────────────────────────────────────────────── */

export interface PoBoqFacts {
  slNo: string;
  qty: number;
  budgetPrice: number;
  needsDrawing: boolean;
  needsInspection: boolean;
}

/** A stored moment to the nanosecond; empty for an order from before it was kept. */
const momentKey = (value: unknown): string => {
  const stamp = value as { seconds?: unknown; nanoseconds?: unknown } | null | undefined;
  return typeof stamp?.seconds === "number" ? `${stamp.seconds}.${Number(stamp.nanoseconds) || 0}` : String(value ?? "");
};

/** Whether an order is as it was when it was read. Every change to one moves its `updatedAt`. */
export const isSameRevision = (
  seen: Pick<PurchaseOrder, "updatedAt">,
  live: Pick<PurchaseOrder, "updatedAt">,
): boolean => momentKey(seen.updatedAt) === momentKey(live.updatedAt);

/** A BOQ row's own headings are its field names. */
export const poBoqFacts = (item: Record<string, unknown>): PoBoqFacts => ({
  slNo: tidy(item["BOQ SL No"]),
  qty: toNumber(item["QTY"]),
  budgetPrice: toNumber(item["Budget Price"]),
  needsDrawing: tidy(item.MDL).toLowerCase() === "yes",
  needsInspection: isInspectionRequired(item["Inspection Required"]),
});

/** The BOQ items an order's lines are for, each once. */
export const poBoqItemIds = (po: Pick<PurchaseOrder, "items">): string[] => [
  ...new Set((po.items ?? []).map((item) => tidy(item.boqItemId)).filter(Boolean)),
];

/** The RFQs and indents the lines came from, each once, in the order they appear. */
export function poSources(
  po: Pick<PurchaseOrder, "items" | "sourceRfqIds" | "sourceRfqNumbers">,
): { rfqs: Array<{ id: string; number: string }>; indents: string[] } {
  const rfqs = new Map<string, string>();
  const indents = new Set<string>();
  for (const item of po.items ?? []) {
    if (item.sourceRfqId && !rfqs.get(item.sourceRfqId)) rfqs.set(item.sourceRfqId, tidy(item.sourceRfqNumber));
    if (tidy(item.sourceIndentNumber)) indents.add(tidy(item.sourceIndentNumber));
  }
  // An order raised by awarding an RFQ names it on the order itself.
  (po.sourceRfqIds ?? []).forEach((id, index) => {
    if (id && !rfqs.get(id)) rfqs.set(id, tidy(po.sourceRfqNumbers?.[index]));
  });
  return { rfqs: [...rfqs].map(([id, number]) => ({ id, number: number || "RFQ" })), indents: [...indents] };
}

/* ── against the budget ─────────────────────────────────────────────────────────────────────── */

export interface PoBudget {
  /** The lines that have a budget price, at that price. */
  value: number;
  /** What those same lines are ordered at, less `value`: above zero is over budget. */
  difference: number;
  /** Lines without a budget price, which nothing can be said about. */
  missing: number;
}

export function poBudget(po: Pick<PurchaseOrder, "items">, boq: ReadonlyMap<string, PoBoqFacts>): PoBudget {
  const budget: PoBudget = { value: 0, difference: 0, missing: 0 };
  for (const item of po.items ?? []) {
    const price = item.boqItemId ? (boq.get(item.boqItemId)?.budgetPrice ?? 0) : 0;
    if (price <= 0) {
      budget.missing += 1;
      continue;
    }
    const planned = price * toNumber(item.qty);
    budget.value += planned;
    budget.difference += toNumber(item.amount) - planned;
  }
  // Half a paisa either way is the crumb of adding fractions, not a difference.
  if (Math.abs(budget.difference) < 0.005) budget.difference = 0;
  return budget;
}

/* ── commitment ─────────────────────────────────────────────────────────────────────────────── */

/**
 * The value committed against each BOQ item: the project's issued and received orders, and this
 * order, which is the one being decided on while it is a draft. Other drafts commit nothing.
 */
export function committedByBoqItem(orders: readonly PurchaseOrder[], poId: string): Map<string, number> {
  const committed = new Map<string, number>();
  for (const po of orders) {
    const counts = po.status === "Issued" || po.status === "Received" || (po.status === "Draft" && po.id === poId);
    if (!counts) continue;
    for (const item of po.items ?? []) {
      if (!item.boqItemId) continue;
      committed.set(item.boqItemId, (committed.get(item.boqItemId) ?? 0) + toNumber(item.amount));
    }
  }
  return committed;
}

export interface PoCommitmentException {
  boqItemId: string;
  boqSlNo: string;
  description: string;
  boqValue: number;
  committedValue: number;
}

/**
 * The BOQ items on this order whose committed value has run past their BOQ value by more than the
 * tolerance. An item without a budget price has no BOQ value to compare with, and is left out.
 */
export function poCommitmentExceptions(
  po: Pick<PurchaseOrder, "items">,
  boq: ReadonlyMap<string, PoBoqFacts>,
  committed: ReadonlyMap<string, number>,
  tolerancePct: number,
): PoCommitmentException[] {
  const exceptions = new Map<string, PoCommitmentException>();
  for (const item of po.items ?? []) {
    if (!item.boqItemId || exceptions.has(item.boqItemId)) continue;
    const facts = boq.get(item.boqItemId);
    const boqValue = (facts?.qty ?? 0) * (facts?.budgetPrice ?? 0);
    const committedValue = committed.get(item.boqItemId) ?? 0;
    if (!boqValue || !isCommitmentOverBoq(boqValue, 0, committedValue, tolerancePct)) continue;
    exceptions.set(item.boqItemId, {
      boqItemId: item.boqItemId,
      boqSlNo: facts?.slNo || "—",
      description: item.description,
      boqValue,
      committedValue,
    });
  }
  return [...exceptions.values()];
}

/** What the buyer asks to have accepted along with the order, as the request keeps it. */
export const poIssueExceptions = (
  gaps: readonly FlowDownObligation[],
  commitments: readonly PoCommitmentException[],
): PoIssueException[] => [
  ...gaps.map((gap) => ({ kind: "flow-down" as const, label: gap.label })),
  ...commitments.map((exception) => ({
    kind: "commitment" as const,
    label: `${exception.boqSlNo} — ${exception.description}`,
    detail: `Committed ${formatCurrency(exception.committedValue)} against a BOQ value of ${formatCurrency(exception.boqValue)}`,
  })),
];

/* ── issue approval ─────────────────────────────────────────────────────────────────────────── */

/** The requests to issue one order, newest first. */
export const poIssueRequests = (
  approvals: readonly PoIssueApproval[],
  poId: string,
): PoIssueApproval[] =>
  approvals
    .filter((approval) => approval.poId === poId)
    .sort((a, b) => millisOf(b.createdAt) - millisOf(a.createdAt));

export type PoIssueStanding =
  | { kind: "none"; request: null }
  /** With a reviewer. */
  | { kind: "waiting"; request: PoIssueApproval }
  /** Sent back to the buyer; the request stays open at the first stage. */
  | { kind: "correction"; request: PoIssueApproval }
  /** Turned down. The order is still a draft and may be sent again. */
  | { kind: "rejected"; request: PoIssueApproval };

/** Where a draft's approval stands. An order that is no longer a draft has nothing pending. */
export function poIssueStanding(
  po: Pick<PurchaseOrder, "id" | "status">,
  requests: readonly PoIssueApproval[],
): PoIssueStanding {
  const none: PoIssueStanding = { kind: "none", request: null };
  if (po.status !== "Draft") return none;
  const open = openIssueRequestForPo([...requests], po.id);
  if (open) return { kind: open.status === "Needs Correction" ? "correction" : "waiting", request: open };
  const last = poIssueRequests(requests, po.id)[0];
  return last?.status === "Rejected" ? { kind: "rejected", request: last } : none;
}

/** The last thing a reviewer did on a request, for its comment. */
export const lastIssueAction = (request: PoIssueApproval) =>
  [...(request.actionLogs ?? [])].sort((a, b) => millisOf(b.timestamp) - millisOf(a.timestamp))[0] ?? null;

/**
 * Whether an order may still be changed. Not while a reviewer has it, who would approve something
 * they did not read, and not once it is issued, when the vendor holds a copy.
 */
export const canEditPo = (standing: PoIssueStanding, po: Pick<PurchaseOrder, "status">): boolean =>
  po.status === "Draft" && standing.kind !== "waiting";

const termFigure = (value: number | null | undefined, unit: string): string =>
  value === null || value === undefined
    ? ""
    : `${value.toLocaleString("en-IN", { maximumFractionDigits: 3 })}${unit}`;

/** The terms an order keeps apart from its text, as they read on the screen and on paper; empty when not given. */
export const poTermFacts = (
  po: Pick<
    PurchaseOrder,
    "paymentTerms" | "deliveryTime" | "warrantyMonths" | "ldRatePct" | "ldCapPct" | "performanceSecurityPct"
  >,
): Array<{ label: string; value: string }> => [
  { label: "Payment terms", value: tidy(po.paymentTerms) },
  { label: "Delivery time", value: tidy(po.deliveryTime) },
  { label: "Warranty", value: termFigure(po.warrantyMonths, po.warrantyMonths === 1 ? " month" : " months") },
  { label: "Liquidated damages", value: termFigure(po.ldRatePct, "% a week") },
  { label: "Damages up to", value: termFigure(po.ldCapPct, "%") },
  { label: "Performance security", value: termFigure(po.performanceSecurityPct, "%") },
];

/* ── the signed copy ────────────────────────────────────────────────────────────────────────── */

export const SIGNED_COPY_ACCEPT = ".pdf,.png,.jpg,.jpeg";
export const SIGNED_COPY_LIMIT_MB = 25;

/** Why a file cannot be the signed copy; empty when it can. A browser lets a user pick any file. */
export function signedCopyProblem(file: { name: string; size: number }): string {
  if (!/\.(pdf|png|jpe?g)$/i.test(file.name)) return "Choose a PDF, or a PNG or JPG picture of the signed order.";
  if (!file.size) return "This file is empty. Scan or save it again.";
  if (file.size > SIGNED_COPY_LIMIT_MB * 1024 * 1024) {
    return `This file is larger than ${SIGNED_COPY_LIMIT_MB} MB. Scan it at a lower quality and try again.`;
  }
  return "";
}

/** Where the signed copy is kept. Its own name goes in the path with nothing a path cannot hold. */
export const signedCopyPath = (globalProjectId: string, poId: string, fileName: string, now: number): string =>
  `project-management/purchase-orders/${globalProjectId}/${poId}/approved-${now}-${fileName.replace(/[^A-Za-z0-9._-]/g, "_")}`;

/* ── Excel ──────────────────────────────────────────────────────────────────────────────────── */

const QTY_FORMAT = "#,##0.###";

export const PO_SUPPLY_EXPORT_COLUMNS = [
  { header: "Line", key: "line", width: 7 },
  { header: "BOQ SL No", key: "boqSlNo", width: 14 },
  { header: "Description", key: "description", width: 50 },
  { header: "Unit", key: "unit", width: 9 },
  { header: "On Order", key: "ordered", width: 13, numFmt: QTY_FORMAT },
  ...PO_SUPPLY_STAGES.map((stage) => ({
    header: stage.label,
    key: stage.key as string,
    width: 16,
    numFmt: QTY_FORMAT,
  })),
  { header: "Next Step", key: "next", width: 26 },
];

/** What a stage's cell says: a quantity, or the words that stand in for one. */
export function poStageCell(progress: PoLineProgress, key: PoStageKey): number | string {
  const stage = progress.stages[key];
  if (!stage.isNeeded) return "Not needed";
  return stage.recorded || stage.passedQty;
}

export const poNextStageName = (progress: PoLineProgress): string =>
  PO_SUPPLY_STAGES.find((stage) => stage.key === progress.next)?.name ?? "Complete";

/** How far each line has come, for the order's Excel file. */
export function poSupplyExportRows(
  po: Pick<PurchaseOrder, "items">,
  lines: readonly PoLineProgress[],
  boqSlNoOf: (boqItemId: string) => string,
): Array<Record<string, unknown>> {
  const progressOf = new Map(lines.map((line) => [line.lineId, line]));
  return (po.items ?? []).flatMap((item, index) => {
    const progress = progressOf.get(resolvePoLineId(item, index));
    if (!progress) return [];
    return [
      {
        line: index + 1,
        boqSlNo: item.boqItemId ? boqSlNoOf(item.boqItemId) : "",
        description: tidy(item.description),
        unit: tidy(item.unit),
        ordered: progress.orderedQty,
        ...Object.fromEntries(PO_SUPPLY_STAGES.map(({ key }) => [key, poStageCell(progress, key)])),
        next: poNextStageName(progress),
      },
    ];
  });
}
