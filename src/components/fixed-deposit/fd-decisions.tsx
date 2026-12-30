"use client";

/** Deciding a request: who may, and the dialog that asks for remarks. Used by every list and the FD's own page. */

import { useState } from "react";
import { Check, RotateCcw, Undo2, X } from "lucide-react";
import { useFD, useFDAction } from "@/components/fixed-deposit/fd-kit";
import { FormDialog } from "@/components/shared/form-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { isNamed, nobody } from "@/lib/bank-guarantee-config";
import type { FDApprovalRecord } from "@/lib/fixed-deposit";
import { FD_STEP_NAMES, type FDStep } from "@/lib/fixed-deposit-config";
import { decideFDRequest, type FDDecision } from "@/lib/fixed-deposit-service";

const ACTIONS = [
  { action: "APPROVE", label: "Approve", right: "Approve", icon: Check, tone: "text-emerald-700" },
  { action: "RETURN", label: "Send Back", right: "Return", icon: RotateCcw, tone: "text-amber-700" },
  { action: "REJECT", label: "Refuse", right: "Reject", icon: X, tone: "text-rose-700" },
  { action: "WITHDRAW", label: "Withdraw", right: null, icon: Undo2, tone: "text-muted-foreground" },
] as const;

export interface FDRequestRef {
  step: FDStep;
  recordId: string;
  /** What it is, for the dialog: "₹5,00,000 of FD 12 to BG 7". */
  summary: string;
  createdBy?: string;
  /** The waiting approval, when one was raised. */
  approval?: FDApprovalRecord;
}

/** What the person signed in may do with a waiting request. */
export function useFDDecisions() {
  const { actor, mayDecide, settings } = useFD();
  const boss = actor.role === "Super Admin";
  return ({ step, createdBy, approval }: FDRequestRef) => {
    const own = [createdBy, approval?.requestedBy].includes(actor.userId);
    const mine =
      boss ||
      (isNamed(approval?.approvers ?? nobody(), actor) &&
        (settings.allowSelfApproval || !own));
    return ACTIONS.filter(({ action, right }) =>
      right === null
        ? own || boss
        : mine &&
          mayDecide(right, step) &&
          // Only a deposit can be corrected and sent again; the rest are asked for anew.
          (action !== "RETURN" || step === "FD"),
    );
  };
}

export function FDDecisionButtons({
  request,
  onDone,
  compact = false,
}: {
  request: FDRequestRef;
  onDone: () => void;
  /** In a table row: icons only, each with its name. */
  compact?: boolean;
}) {
  const { actor } = useFD();
  const actions = useFDDecisions()(request);
  const { run, working } = useFDAction(onDone);
  const [chosen, setChosen] = useState<FDDecision | null>(null);
  const [comments, setComments] = useState("");
  if (!actions.length) return null;
  const now = ACTIONS.find((entry) => entry.action === chosen);
  const needsReason = chosen === "RETURN" || chosen === "REJECT";
  const decide = async () => {
    if (!chosen) return;
    const done = await run(
      () =>
        decideFDRequest(request.step, request.recordId, chosen, comments, actor, {
          approvalId: request.approval?.id,
        }),
      (outcome) =>
        outcome === "NEXT"
          ? "Approved, and sent to the next stage"
          : `${FD_STEP_NAMES[request.step]} ${{ APPROVE: "approved", RETURN: "sent back", REJECT: "refused", WITHDRAW: "withdrawn" }[chosen]}`,
    );
    if (!done) return;
    setChosen(null);
    setComments("");
  };
  return (
    <>
      {actions.map(({ action, label, icon: Icon, tone }) => (
        <Button
          key={action}
          type="button"
          size={compact ? "icon" : "default"}
          variant={
            compact ? "ghost" : action === "APPROVE" ? "default" : "outline"
          }
          aria-label={compact ? `${label}: ${request.summary}` : undefined}
          title={compact ? label : undefined}
          className={compact ? tone : undefined}
          onClick={() => setChosen(action)}
        >
          <Icon className={compact ? "h-4 w-4" : "mr-2 h-4 w-4"} />
          {!compact && label}
        </Button>
      ))}
      <FormDialog
        open={Boolean(chosen)}
        onOpenChange={(open) => !open && !working && setChosen(null)}
        size="sm"
        title={`${now?.label ?? ""}: ${FD_STEP_NAMES[request.step]}`}
        description={[request.approval?.stage, request.summary]
          .filter(Boolean)
          .join(" · ")}
        submitLabel={now?.label}
        submitting={working}
        submitDisabled={needsReason && !comments.trim()}
        onSubmit={(event) => {
          event.preventDefault();
          void decide();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="fd-decision" className="text-xs font-medium">
            {needsReason ? "Reason" : "Remarks"}
            {needsReason && (
              <span className="ml-0.5 text-rose-500" aria-hidden="true">
                *
              </span>
            )}
          </Label>
          <Textarea
            id="fd-decision"
            value={comments}
            onChange={(event) => setComments(event.target.value)}
          />
        </div>
      </FormDialog>
    </>
  );
}
