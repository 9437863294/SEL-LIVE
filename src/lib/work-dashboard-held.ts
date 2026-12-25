/**
 * Which requisitions the Work dashboard must leave out of "awaiting action".
 *
 * A Verification step holds a requisition while its status stays the one it had (Pending, Received
 * or Received for Payment), so counting by status alone tells finance that a requisition waiting on
 * somebody's approval is theirs to move. The people the step names have their own row for it.
 *
 * Pure, so it runs under plain node for tests.
 */

import { SEGMENT_STATUS, placeSteps, type FlowStepLike } from './daily-requisition-flow.ts';

/**
 * One count to take off per approval step: the requisitions with this `heldAt` and this status.
 * The same reading as `heldStep`: a step that can hold nothing, or a `heldAt` left behind after the
 * status moved on, holds nothing back.
 */
export function heldCountsToSubtract(
  steps: readonly FlowStepLike[],
  statuses: readonly string[],
): Array<{ heldAt: string; status: string }> {
  return placeSteps(steps).flatMap((placed) => {
    if (placed.role !== 'verification' || placed.segment === null) return [];
    const status = SEGMENT_STATUS[placed.segment];
    return placed.key && statuses.includes(status) ? [{ heldAt: placed.key, status }] : [];
  });
}
