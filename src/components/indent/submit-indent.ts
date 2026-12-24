"use client";

/**
 * Sends a draft indent for approval and says where it went — for the register's Submit and the
 * form's "Save and submit", which must do exactly the same.
 */

import { logUserActivity } from "@/lib/activity-logger";
import { submitIndentForApproval } from "@/lib/project-management-indent-entries";
import { INDENT_ACTIVITY_MODULE } from "@/lib/project-management-indent-workflow";
import type { User, WorkflowStep } from "@/lib/types";
import { approvalResolvers, handover } from "@/components/indent/approval-support";

export interface SubmitOutcome {
  title: string;
  description: string;
  /** Submitted, but somebody has to act before it can move on. */
  needsAttention: boolean;
}

export async function submitDraftIndent({
  projectId,
  projectName,
  indent,
  steps,
  user,
  users,
}: {
  projectId: string;
  projectName: string;
  indent: { id: string; indentNumber: string; totalAmount: number };
  steps: WorkflowStep[];
  user: Pick<User, "id" | "name" | "email">;
  users: readonly User[];
}): Promise<SubmitOutcome> {
  const resolvers = approvalResolvers(projectId, indent.totalAmount);
  const result = await submitIndentForApproval({
    projectId,
    indentId: indent.id,
    steps,
    actor: { id: user.id, name: user.name ?? "" },
    ...resolvers,
  });

  void logUserActivity({
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    module: INDENT_ACTIVITY_MODULE,
    action: "Submit Indent",
    recordId: indent.id,
    recordRef: indent.indentNumber,
    details: { indentNumber: indent.indentNumber, project: projectName },
  });

  if (result.reserves) {
    return {
      title: "Indent approved",
      description: `${indent.indentNumber}: no approval stages are set up, so it is approved and now holds its BOQ quantities.`,
      needsAttention: false,
    };
  }
  const next = handover(steps[0]?.name ?? "review", resolvers.assigned(), users);
  return {
    title: next.hasNobody ? "Submitted, but nobody is set to approve it" : "Indent submitted",
    description: `${indent.indentNumber}: ${next.text}`,
    needsAttention: next.hasNobody,
  };
}
