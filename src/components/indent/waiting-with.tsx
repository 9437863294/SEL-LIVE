"use client";

/** Where a record waits in its approval, with whom and until when: the first line of its details. */

import { assigneeLines } from "@/components/indent/approval-support";
import { deadlineState, formatMoment } from "@/lib/project-management-supply-deadline";
import type { User } from "@/lib/types";

export function WaitingWith({
  stage,
  assignees,
  deadline,
  users,
  now,
}: {
  stage: string;
  assignees: readonly string[] | undefined;
  deadline: unknown;
  users: readonly User[];
  /** What the deadline is measured from: when the record was read. */
  now: number;
}) {
  const due = deadlineState(deadline, now);
  const people = users.length ? assigneeLines(assignees, users) : [];
  return (
    <p className="break-words text-sm">
      <span className="font-medium">Waiting at {stage || "review"}</span>
      {people.length
        ? ` with ${people.join("; ")}`
        : assignees?.length
          ? ""
          : ". Nobody is set to approve this stage; ask an administrator to add somebody"}
      .{" "}
      {due ? (
        <span className={due.isOverdue ? "font-medium text-rose-700" : "text-muted-foreground"}>
          {due.text} ({formatMoment(deadline)}).
        </span>
      ) : null}
    </p>
  );
}
