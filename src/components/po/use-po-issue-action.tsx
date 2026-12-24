"use client";

/**
 * Acting on a request to issue a purchase order, the same from its approval stage and from the
 * order's own page: the question that says what will happen, the action, its log entry, and what to
 * say once it is through.
 */

import { useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { approvalResolvers, handover, type StageAction } from "@/components/indent/approval-support";
import { StageActionDialog, type StageQuestion } from "@/components/indent/stage-parts";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { payableLabel } from "@/lib/project-management-po-commercial";
import { actOnPoIssue } from "@/lib/project-management-po-entries";
import { formatMoney } from "@/lib/project-management-po-register";
import type { PmPoContext, PoIssueAction, PoIssueApproval } from "@/lib/project-management-po-workflow";
import type { WorkflowStep } from "@/lib/types";

/** What each action does at a stage, to stand after its name: "Reject: closes the request…". */
export function poIssueActionEffect(action: PoIssueAction, steps: readonly WorkflowStep[], index: number): string {
  if (action === "Reject") {
    return "closes the request. The order stays a draft, which can be sent for approval again.";
  }
  if (action === "Needs Correction") {
    return `marks the request as sent back, at ${steps[0]?.name ?? "the first stage"}. The order can then be changed and sent for approval again.`;
  }
  const next = steps[index + 1]?.name;
  return next ? `sends it on to ${next}.` : "issues the order.";
}

const CONFIRM: Record<PoIssueAction, { verb: string; label: string }> = {
  Approve: { verb: "Approve", label: "Approve" },
  Reject: { verb: "Reject", label: "Reject" },
  "Needs Correction": { verb: "Send back", label: "Send back" },
};

function questionFor(
  { approval, action }: { approval: PoIssueApproval; action: StageAction<PoIssueAction> },
  steps: readonly WorkflowStep[],
  onConfirm: StageQuestion["onConfirm"],
): StageQuestion {
  const next = steps[approval.currentStepIndex + 1]?.name;
  const first = steps[0]?.name ?? "the first stage";
  const exceptions = approval.exceptions?.length ?? 0;
  const { verb, label } = CONFIRM[action.name];
  return {
    title: `${verb} ${approval.poNumber}?`,
    consequence: {
      Approve: next
        ? `It goes on to ${next}.`
        : "This is the last stage. The order is issued: its value is committed, and material can be cleared and dispatched against it.",
      Reject: `The request is closed and the order stays a draft. ${approval.requestedByName || "The buyer"} can send it for approval again.`,
      "Needs Correction": `The order stays a draft and the request goes back to ${first}, marked as sent back. The buyer can then change the order, items included, and send it again; it starts at ${first}.`,
    }[action.name],
    facts: [
      { label: "Vendor", value: approval.vendorName || "—" },
      { label: "Order value", value: formatMoney(approval.totalAmount) },
      ...(approval.payableAmount === undefined
        ? []
        : [{ label: payableLabel(approval.gstPct), value: formatMoney(approval.payableAmount) }]),
      { label: "Items", value: Number(approval.itemCount || 0).toLocaleString("en-IN") },
      { label: "Sent by", value: approval.requestedByName || "—" },
    ],
    warning:
      action.name === "Approve" && exceptions
        ? `Approving accepts ${exceptions === 1 ? "its exception" : `its ${exceptions} exceptions`} in your name: ${approval.exceptions.map((exception) => exception.label).join("; ")}.`
        : undefined,
    confirmLabel: label,
    requiresComment: action.requiresComment,
    commentAdvice:
      action.name === "Needs Correction"
        ? "Without a comment nobody will know what to correct."
        : action.name === "Reject"
          ? "Without a comment the reason is not on record."
          : undefined,
    destructive: action.name === "Reject",
    onConfirm,
  };
}

export interface PoIssueActing {
  /** Puts the question for one action on one request. */
  ask: (approval: PoIssueApproval, action: StageAction<PoIssueAction>) => void;
  /** Draw this once, at page level. */
  dialog: ReactNode;
}

export function usePoIssueAction({
  context,
  projectName,
  steps,
  onChanged,
}: {
  context: PmPoContext;
  projectName: string;
  steps: readonly WorkflowStep[];
  /** Something about the request is different now: read it again. */
  onChanged: () => void;
}): PoIssueActing {
  const { toast } = useToast();
  const { user, users } = useAuth();
  /** The question last asked; `id` tells one from the next. */
  const [asked, setAsked] = useState<{
    id: number;
    approval: PoIssueApproval;
    action: StageAction<PoIssueAction>;
  } | null>(null);

  const act = async (approval: PoIssueApproval, action: PoIssueAction, comment: string) => {
    if (!user) throw new Error("You have been signed out. Sign in again, then retry.");
    const resolvers = approvalResolvers(context.globalProjectId, approval.totalAmount);
    let result: Awaited<ReturnType<typeof actOnPoIssue>>;
    try {
      result = await actOnPoIssue({
        globalProjectId: context.globalProjectId,
        approvalId: approval.id,
        seen: approval,
        action,
        comment,
        steps: [...steps],
        actor: { id: user.id, name: user.name },
        ...resolvers,
      });
    } catch (error) {
      // Most likely somebody else acted on it first: the page behind the question catches up.
      onChanged();
      throw error;
    }

    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: context.activityModule,
      action: `PO Issue ${action}`,
      recordId: approval.poId,
      recordRef: approval.poNumber,
      details: {
        project: projectName,
        poNumber: approval.poNumber,
        vendor: approval.vendorName,
        stage: approval.currentStepName,
        totalAmount: approval.totalAmount,
        ...(comment ? { remarks: comment } : {}),
      },
    });

    if (result.issued) {
      toast({
        title: "Purchase order issued",
        description: `${approval.poNumber} is a commitment now. Print the vendor's copy from its page.`,
      });
    } else if (action === "Reject") {
      toast({ title: "Request rejected", description: `${approval.poNumber} is still a draft.` });
    } else {
      const stage =
        action === "Needs Correction" ? steps[0]?.name : steps[approval.currentStepIndex + 1]?.name;
      const next = handover(stage ?? "the next stage", resolvers.assigned(), users);
      toast({
        title: next.hasNobody
          ? "Saved, but nobody is set to act on it next"
          : action === "Needs Correction"
            ? "Sent back for correction"
            : "Approved at this stage",
        description: `${approval.poNumber}: ${next.text}`,
        variant: next.hasNobody ? "destructive" : undefined,
      });
    }
    onChanged();
  };

  return {
    ask: (approval, action) => setAsked((current) => ({ id: (current?.id ?? 0) + 1, approval, action })),
    dialog: asked ? (
      <StageActionDialog
        key={asked.id}
        question={questionFor(asked, steps, (comment) => act(asked.approval, asked.action.name, comment))}
      />
    ) : null,
  };
}
