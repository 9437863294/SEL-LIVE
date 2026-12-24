/**
 * The manufacturing clearance approval lifecycle.
 *
 * Clearing manufacturing is what lets a vendor start production: `canRequestInspection` in
 * supply-gates.ts only opens once MC reads "Cleared", and the traceability and dashboard views
 * treat it as the gate being passed.
 *
 * Two kinds of request are kept in `mcClearanceApprovals`:
 *
 * - One for a clearance document (`mcId`, which is also the request's own id), opened when it is
 *   submitted while the workflow is set to "Decided through the approval stages". Its rules are in
 *   `project-management-decision-stages.ts`, its writes in `project-management-mc-approval.ts`.
 * - One for a single BOQ item, from before clearances had quantities. Nothing opens these any more;
 *   the transitions below still see the ones there are through to their end.
 *
 * Pure (no Firebase, no React) so the transition rules stay unit-testable.
 */

import type { ActionLog, WorkflowStep } from "@/lib/types";
import { isRequestSettled, requestsAtStage } from "./project-management-decision-stages.ts";

export const MC_PERMISSION_RESOURCE = "Project Management.Manufacturing Clearance";
export const MC_ACTIVITY_MODULE = "Project Management";
export const MC_BASE_PATH = "/project-management/manufacturing-clearance";

export const MC_CLEARANCE_WORKFLOW_DOC_ID = "mc-clearance-workflow";
/** Project-level register: `projects/{globalProjectId}/mcClearanceApprovals`. */
export const MC_CLEARANCE_APPROVAL_COLLECTION = "mcClearanceApprovals";

export const MC_APPROVAL_STATUSES = [
  "Pending",
  "In Progress",
  "Needs Correction",
  "Approved",
  "Rejected",
  // Taken back with its clearance by whoever raised it.
  "Withdrawn",
] as const;

export type McApprovalStatus = (typeof MC_APPROVAL_STATUSES)[number];

export const isTerminalMcApprovalStatus = (status: McApprovalStatus): boolean => isRequestSettled(status);

export interface McClearanceApproval {
  id: string;
  /** The clearance document it decides, and its number. Absent on a request for one BOQ item. */
  mcId?: string;
  mcNumber?: string;
  /** How many order lines the clearance has. */
  lineCount?: number;
  /** Quantity at the order's rates: what approval by value goes by. */
  totalAmount?: number;
  /** The BOQ item whose gate this would open, for a request about one item; else empty. */
  boqItemId: string;
  boqSlNo: string;
  description: string;
  poId: string;
  poNumber: string;
  vendorName: string;
  /** The clearance date the requester proposed. */
  clearedDate: string;
  remarks: string;
  requestedBy: string;
  requestedByName: string;
  createdAt?: unknown;
  status: McApprovalStatus;
  currentStepIndex: number;
  /** The stage's own id, which finds it when stages are added or moved. Absent on older requests. */
  currentStepId?: string;
  currentStepName: string;
  assignees: string[];
  deadline?: unknown;
  actionLogs: ActionLog[];
  /** Set once the approved request has actually written the MC record as Cleared. */
  clearedAt?: unknown;
  projectId: string;
  mappingId: string;
}

export const MC_APPROVAL_ACTIONS = ["Approve", "Reject", "Needs Correction"] as const;

export type McApprovalAction = (typeof MC_APPROVAL_ACTIONS)[number];

export const DEFAULT_MC_CLEARANCE_STEPS: WorkflowStep[] = [
  {
    id: "1",
    name: "Technical Review",
    tat: 24,
    assignmentType: "User-based",
    assignedTo: [],
    actions: ["Approve", "Reject", "Needs Correction"],
    upload: "Optional",
    description: "Confirm the approved drawing and specification match what the vendor will build.",
  },
  {
    id: "2",
    name: "Clearance Approval",
    tat: 24,
    assignmentType: "User-based",
    assignedTo: [],
    actions: ["Approve", "Reject"],
    upload: "Optional",
    description: "Authorise the vendor to begin manufacturing.",
  },
];

/**
 * Whether clearing manufacturing needs approval first.
 *
 * A project with no stages configured clears directly, exactly as it did before this workflow —
 * so turning the feature on changes nothing until someone configures it.
 */
export function mcClearanceRequiresApproval(steps: WorkflowStep[]): boolean {
  return steps.length > 0;
}

export interface McApprovalTransition {
  status: McApprovalStatus;
  currentStepIndex: number;
  currentStepName: string;
  /** True when this transition is what writes the MC record as Cleared. */
  clearsManufacturing: boolean;
}

/** The state a freshly submitted clearance request starts in. */
export function initialMcApprovalState(steps: WorkflowStep[]): McApprovalTransition {
  if (!steps.length) {
    return {
      status: "Approved",
      currentStepIndex: -1,
      currentStepName: "",
      clearsManufacturing: true,
    };
  }
  return {
    status: "Pending",
    currentStepIndex: 0,
    currentStepName: steps[0].name,
    clearsManufacturing: false,
  };
}

/** Where a clearance request lands after `action` is taken on step `currentStepIndex`. */
export function nextMcApprovalState(
  action: McApprovalAction,
  currentStepIndex: number,
  steps: WorkflowStep[],
): McApprovalTransition {
  if (action === "Reject") {
    // The request is refused; the gate stays shut. This is distinct from rejecting the clearance
    // itself, which the register does directly.
    return {
      status: "Rejected",
      currentStepIndex: -1,
      currentStepName: "",
      clearsManufacturing: false,
    };
  }

  if (action === "Needs Correction") {
    return {
      status: "Needs Correction",
      currentStepIndex: 0,
      currentStepName: steps[0]?.name ?? "",
      clearsManufacturing: false,
    };
  }

  const nextIndex = currentStepIndex + 1;
  if (nextIndex >= steps.length) {
    return {
      status: "Approved",
      currentStepIndex: -1,
      currentStepName: "",
      clearsManufacturing: true,
    };
  }

  return {
    status: "In Progress",
    currentStepIndex: nextIndex,
    currentStepName: steps[nextIndex]?.name ?? "",
    clearsManufacturing: false,
  };
}

export function canActOnMcApproval(
  approval: Pick<McClearanceApproval, "status" | "assignees">,
  userId: string,
): boolean {
  if (isTerminalMcApprovalStatus(approval.status)) return false;
  return approval.assignees.includes(userId);
}

/** Clearance requests sitting on a given step, for the stage screens. */
export function mcApprovalsForStep<
  T extends Pick<McClearanceApproval, "status" | "currentStepIndex" | "currentStepId">,
>(approvals: T[], stepId: string, steps: WorkflowStep[]): T[] {
  return requestsAtStage(approvals, stepId, steps);
}

/**
 * The open request for a BOQ item, if any — so the register can show "awaiting approval" on that
 * row rather than offering Clear again.
 */
export function openMcRequestForBoqItem<
  T extends Pick<McClearanceApproval, "boqItemId" | "status">,
>(approvals: T[], boqItemId: string): T | null {
  return (
    approvals.find(
      (approval) =>
        approval.boqItemId === boqItemId && !isTerminalMcApprovalStatus(approval.status),
    ) ?? null
  );
}

export const mcApprovalStatusStyles: Record<McApprovalStatus, string> = {
  Pending: "bg-amber-100 text-amber-800 border-amber-200",
  "In Progress": "bg-blue-100 text-blue-800 border-blue-200",
  "Needs Correction": "bg-orange-100 text-orange-800 border-orange-200",
  Approved: "bg-emerald-100 text-emerald-800 border-emerald-200",
  Rejected: "bg-red-100 text-red-800 border-red-200",
  Withdrawn: "bg-slate-100 text-slate-700 border-slate-200",
};

/* ---------------- host context ---------------- */

export interface PmMcContext {
  mappingId: string;
  globalProjectId: string;
  permissionResource: string;
  activityModule: string;
  /** `mcHref()` is the hub, `mcHref("documents")`, ``mcHref(`stage/${stepId}`)`` the rest.
   * Returns "#" with no mapping id, which the nav cards already render as disabled. */
  mcHref: (suffix?: string) => string;
  parentHref: string;
}

export function projectManagementMcContext(
  mappingId: string,
  globalProjectId: string,
): PmMcContext {
  const query = mappingId ? `?project=${encodeURIComponent(mappingId)}` : "";
  return {
    mappingId,
    globalProjectId,
    permissionResource: MC_PERMISSION_RESOURCE,
    activityModule: MC_ACTIVITY_MODULE,
    mcHref: (suffix) =>
      mappingId ? `${suffix ? `${MC_BASE_PATH}/${suffix}` : MC_BASE_PATH}${query}` : "#",
    parentHref: mappingId ? `/project-management/supply${query}` : "#",
  };
}
