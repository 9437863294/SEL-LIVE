/**
 * How a manufacturing clearance or an inspection result is decided: on the register, in one step, or
 * through the approval stages.
 *
 * The choice is an added field on the workflow's own document, beside its stages, so it holds for
 * every project. A record stays with the way it was submitted: one with an open request goes on
 * through its stages whatever is chosen later, and one without is decided on the register. Only when
 * no stage is left at all does the register decide everything.
 *
 * Pure (no Firebase, no React), so the rules run under `node --test`. The reading and writing they
 * share is in `project-management-decision-requests.ts`.
 */

import type { ActionLog, WorkflowStep } from "@/lib/types";

/* ── The choice ─────────────────────────────────────────────────────────────────────────────── */

export type DecisionRoute = "register" | "stages";

/** The choice as stored on a workflow document. Never saved, or something else, is the register. */
export const readDecisionRoute = (workflow: Record<string, unknown> | undefined): DecisionRoute =>
  workflow?.decidedThrough === "stages" ? "stages" : "register";

/** The way that holds: stages nobody has set up cannot decide anything. */
export const routeInForce = (route: DecisionRoute, stageCount: number): DecisionRoute =>
  route === "stages" && stageCount > 0 ? "stages" : "register";

/* ── Where a request stands ─────────────────────────────────────────────────────────────────── */

/** What a clearance request and an inspection result request share here. */
export interface DecisionRequest {
  status: string;
  /** Where its stage stood among the stages when it got there; -1 at none. */
  currentStepIndex: number;
  /** The stage itself. Absent on the requests of the earlier item-by-item approvals. */
  currentStepId?: string;
  currentStepName?: string;
  assignees?: readonly string[];
  requestedBy?: string;
  actionLogs?: readonly ActionLog[];
}

/** A request is over once approved, refused, or taken back by the person who sent it. */
export const isRequestSettled = (status: string): boolean =>
  status === "Approved" || status === "Rejected" || status === "Withdrawn";

export const isRequestOpen = <T extends DecisionRequest>(request: T | null | undefined): request is T =>
  request !== null && request !== undefined && !isRequestSettled(request.status);

/**
 * With the person who submitted it, to be corrected and sent again. The requests of the earlier
 * item-by-item approvals were marked the same way but stayed at the first stage; those are not.
 */
export const isSentBack = (request: DecisionRequest | null | undefined): boolean =>
  request?.status === "Needs Correction" && request.currentStepIndex < 0;

/** Open, and at a stage: somebody has been asked to decide it. */
export const isInStages = (request: DecisionRequest | null | undefined): boolean =>
  isRequestOpen(request) && !isSentBack(request);

/** The words for a stage that is not one: the submitter's own turn. */
export const CORRECTION_STAGE = "Correction";

/**
 * Who sent it back, at which stage and why. Null unless it is with its submitter now, and when it is
 * there because it was taken back rather than sent.
 */
export function returnOf(request: DecisionRequest | null | undefined): ActionLog | null {
  if (!request || !isSentBack(request)) return null;
  const last = request.actionLogs?.[request.actionLogs.length - 1];
  return last?.action === "Needs Correction" ? last : null;
}

/**
 * Who decides a record that is waiting: the register, the people of a stage, or its submitter who has
 * to correct it first. `unknown` while its request could not be read: nobody may be offered a
 * decision that may not be theirs.
 */
export type Standing = "register" | "stages" | "correction" | "unknown";

export function standingOf({
  isStaged,
  isRead,
  request,
  stageCount,
}: {
  /** The record is marked as submitted through the stages. */
  isStaged: boolean;
  isRead: boolean;
  request: DecisionRequest | null | undefined;
  /** How many stages there are now. With none left, the register is the only one to decide. */
  stageCount: number;
}): Standing {
  if (!isStaged) return "register";
  if (!isRead) return "unknown";
  if (isSentBack(request)) return "correction";
  return isRequestOpen(request) && stageCount > 0 ? "stages" : "register";
}

type StagePlace = Pick<DecisionRequest, "currentStepIndex" | "currentStepId">;

const indexOfStage = (steps: readonly WorkflowStep[], stageId: string | undefined): number =>
  stageId ? steps.findIndex((step) => String(step.id) === String(stageId)) : -1;

/**
 * Where a request stands among the stages there are now. It is found by its stage, so stages added or
 * moved around it change nothing. One whose stage was taken off is listed at the stage now in that
 * place, or at the last, so that it is not lost. -1 when it is at none.
 */
export function stageIndexNow(request: StagePlace, steps: readonly WorkflowStep[]): number {
  if (request.currentStepIndex < 0 || !steps.length) return -1;
  const own = indexOfStage(steps, request.currentStepId);
  return own >= 0 ? own : Math.min(request.currentStepIndex, steps.length - 1);
}

/** The open requests that wait at a stage. */
export function requestsAtStage<T extends Pick<DecisionRequest, "status"> & StagePlace>(
  requests: readonly T[],
  stageId: string,
  steps: readonly WorkflowStep[],
): T[] {
  const stageIndex = indexOfStage(steps, stageId);
  if (stageIndex < 0) return [];
  return requests.filter(
    (request) => !isRequestSettled(request.status) && stageIndexNow(request, steps) === stageIndex,
  );
}

/* ── What an action brings ──────────────────────────────────────────────────────────────────── */

export type StageActionName = "Approve" | "Reject" | "Needs Correction";

/** `next` carries the stage it goes on to. */
export type StageOutcome =
  | { kind: "next"; index: number }
  | { kind: "approved" }
  | { kind: "rejected" }
  | { kind: "sentBack" };

export function stageOutcome(
  action: StageActionName,
  request: StagePlace,
  steps: readonly WorkflowStep[],
): StageOutcome {
  if (action === "Reject") return { kind: "rejected" };
  if (action === "Needs Correction") return { kind: "sentBack" };
  // Where its own stage was taken off, the people of the stage now in that place are still to be asked.
  const isStageGone = Boolean(request.currentStepId) && indexOfStage(steps, request.currentStepId) < 0;
  const next = isStageGone ? request.currentStepIndex : stageIndexNow(request, steps) + 1;
  return next < steps.length ? { kind: "next", index: next } : { kind: "approved" };
}

/** A refusal and a return each have to say why, whatever the stage asks for. */
export const needsReason = (action: StageActionName): boolean => action !== "Approve";

/* ── Two people at once ─────────────────────────────────────────────────────────────────────── */

/** What tells a request from the same one after somebody else has acted on it. */
export interface RequestVersion {
  status: string;
  currentStepIndex: number;
  /** Every action adds a line, so a request that came back to the same stage is still told apart. */
  logCount: number;
}

export const versionOf = (request: DecisionRequest): RequestVersion => ({
  status: request.status,
  currentStepIndex: request.currentStepIndex,
  logCount: request.actionLogs?.length ?? 0,
});

/** Why somebody cannot act on a request as it is now; empty when they can. */
export function actRefusal(
  request: DecisionRequest | null | undefined,
  seen: RequestVersion,
  userId: string,
): string {
  if (!request) return "This request is no longer there. Reload the page to see what waits now.";
  const now = versionOf(request);
  if (isRequestSettled(now.status)) {
    return now.status === "Withdrawn"
      ? "This was taken back by the person who sent it, so there is nothing left to decide."
      : `This has already been ${now.status.toLowerCase()}. Reload the page to see how it stands.`;
  }
  if (now.status !== seen.status || now.currentStepIndex !== seen.currentStepIndex || now.logCount !== seen.logCount) {
    return "Somebody else has acted on this meanwhile. Reload the page to see how it stands.";
  }
  return (request.assignees ?? []).includes(userId) ? "" : "This is no longer waiting for you.";
}

/* ── The value the approver rules go by ─────────────────────────────────────────────────────── */

/** Quantity at the order's rate, added up over the lines, in rupees and paise. */
export const orderValue = (lines: Iterable<{ qty: number; rate?: number }>): number => {
  let sum = 0;
  for (const { qty, rate } of lines) sum += (Number(qty) || 0) * (Number(rate) || 0);
  return Math.round(sum * 100) / 100;
};
