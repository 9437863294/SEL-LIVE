"use client";

/**
 * Where a clearance or an inspection result stands in its approval stages, as its register shows it:
 * who has it now, for the row; and what has happened to it so far, for the details under the row.
 */

import Link from "next/link";
import { ListChecks } from "lucide-react";
import { assigneeNames } from "@/components/indent/approval-support";
import { ApprovalTrail } from "@/components/indent/approval-trail";
import { WaitingWith } from "@/components/indent/waiting-with";
import { Button } from "@/components/ui/button";
import {
  isInStages,
  returnOf,
  stageIndexNow,
  type DecisionRequest,
} from "@/lib/project-management-decision-stages";
import type { User, WorkflowStep } from "@/lib/types";

/** "Technical Review: Asha, Bala", for the Excel file; empty when it waits at no stage. */
export function waitingAtText(request: DecisionRequest | undefined, users: readonly User[]): string {
  if (!request || !isInStages(request)) return "";
  const names = users.length ? assigneeNames(request.assignees, users) : "";
  return [request.currentStepName, names].filter(Boolean).join(": ");
}

/** On the row, in place of the decision: a way to the stage for who is asked, and who has it for the rest. */
export function WaitingCell({
  request,
  steps,
  users,
  userId,
  stageHref,
  subject,
}: {
  request: DecisionRequest;
  steps: readonly WorkflowStep[];
  users: readonly User[];
  userId: string;
  stageHref: (stageId: string) => string;
  /** "MC-20261223-AB12C": tells one "Review" from the next. */
  subject: string;
}) {
  const stage = steps[stageIndexNow(request, steps)];
  if (stage && request.assignees?.includes(userId)) {
    return (
      <Button asChild variant="outline" size="sm" className="h-8 px-2.5 max-sm:min-h-11 max-sm:flex-1">
        <Link href={stageHref(stage.id)} aria-label={`Review ${subject} at ${stage.name}`}>
          <ListChecks className="mr-1.5 h-4 w-4 text-violet-700" aria-hidden="true" />
          Review
        </Link>
      </Button>
    );
  }
  const names = users.length ? assigneeNames(request.assignees, users) : "";
  const text = `Waiting with ${names || "somebody else"}, ${request.currentStepName || stage?.name || "in approval"}`;
  return (
    <span
      className="max-w-full truncate text-xs text-muted-foreground max-sm:w-full sm:max-w-[13rem]"
      title={text}
    >
      {text}
    </span>
  );
}

/** Under the row. Drawn twice, for the card and the table: nothing in it has state or an `id`. */
export function ApprovalStanding({
  request,
  users,
  readAt,
}: {
  request: DecisionRequest & { deadline?: unknown };
  users: readonly User[];
  /** When it was read, to measure the deadline from. */
  readAt: number;
}) {
  const sentBack = returnOf(request);
  return (
    <div className="space-y-3">
      {isInStages(request) ? (
        <WaitingWith
          stage={request.currentStepName ?? ""}
          assignees={request.assignees}
          deadline={request.deadline}
          users={users}
          now={readAt}
        />
      ) : sentBack ? (
        <p className="break-words rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span className="font-medium">
            Sent back by {sentBack.userName || "a reviewer"}
            {sentBack.stepName ? ` at ${sentBack.stepName}` : ""}
          </span>
          {sentBack.comment ? `: “${sentBack.comment}”` : "."}
        </p>
      ) : null}
      {request.actionLogs?.length ? (
        <section className="space-y-1.5">
          <h3 className="text-xs font-semibold text-muted-foreground">Approval so far</h3>
          <ApprovalTrail logs={request.actionLogs} />
        </section>
      ) : null}
    </div>
  );
}
