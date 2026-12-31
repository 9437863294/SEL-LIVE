"use client";

/** Deciding a request, or a step of an issued BG: who may, and the dialog that asks for remarks. Used by the approvals list and the record. */

import { useState } from "react";
import { Check, RotateCcw, X } from "lucide-react";
import { useBG, type Row } from "@/components/bank-guarantee/bg-kit";
import { FormDialog } from "@/components/shared/form-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import {
  bgLabel,
  formatBgCurrency,
  type BGRequest,
} from "@/lib/bank-guarantee";
import { approvalPosition, isNamed } from "@/lib/bank-guarantee-config";
import { decideBGAmendment } from "@/lib/bank-guarantee-records";
import { decideBGRequest, decideBGStep } from "@/lib/bank-guarantee-service";

type Action = "APPROVE" | "RETURN" | "REJECT";
const ACTIONS = [
  { action: "APPROVE", label: "Approve", right: "Approve", icon: Check },
  { action: "RETURN", label: "Send Back", right: "Return", icon: RotateCcw },
  { action: "REJECT", label: "Refuse", right: "Reject", icon: X },
] as const;

/** Where a waiting request stands, and whether it waits on the person signed in. */
export function useBGApproval() {
  const { actor, may, settings } = useBG();
  const boss = actor.role === "Super Admin";
  return (request: BGRequest) => {
    const position = approvalPosition(settings, request);
    const mine =
      Boolean(position) &&
      (boss ||
        (isNamed(position!.stage.approvers, actor) &&
          (settings.allowSelfApproval || request.createdBy !== actor.userId)));
    return {
      position,
      actions: mine
        ? ACTIONS.filter((entry) => may(entry.right, "Pending Approvals"))
        : [],
    };
  };
}

export function BGDecisionButtons({
  request,
  onDone,
  compact = false,
}: {
  request: BGRequest;
  onDone: () => void;
  /** In a table row: icons only, each with its name. */
  compact?: boolean;
}) {
  const { toast } = useToast();
  const { actor } = useBG();
  const { actions, position } = useBGApproval()(request);
  const [chosen, setChosen] = useState<Action | null>(null);
  const [comments, setComments] = useState("");
  const [working, setWorking] = useState(false);
  if (!actions.length || !position) return null;
  const now = ACTIONS.find((entry) => entry.action === chosen);
  const decide = async () => {
    if (!chosen) return;
    setWorking(true);
    try {
      const status = await decideBGRequest(
        request.id,
        chosen,
        comments,
        actor,
      );
      toast({
        title:
          status === "PENDING_APPROVAL"
            ? "Approved, and sent to the next stage"
            : `BG request ${bgLabel(status).toLowerCase()}`,
        description: request.referenceNumber,
      });
      setChosen(null);
      setComments("");
      onDone();
    } catch (error) {
      toast({
        title: "The decision was not saved",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      setWorking(false);
    }
  };
  return (
    <>
      {actions.map(({ action, label, icon: Icon }) => (
        <Button
          key={action}
          type="button"
          size={compact ? "icon" : "default"}
          variant={
            compact ? "ghost" : action === "APPROVE" ? "default" : "outline"
          }
          aria-label={compact ? `${label} ${request.referenceNumber}` : undefined}
          title={compact ? label : undefined}
          className={
            compact
              ? {
                  APPROVE: "text-emerald-700",
                  RETURN: "text-amber-700",
                  REJECT: "text-rose-700",
                }[action]
              : undefined
          }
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
        title={`${now?.label ?? ""} ${request.referenceNumber}`}
        description={`${position.stage.name} · ${request.beneficiaryName} · ${formatBgCurrency(request.requestedAmount, request.currency)}`}
        submitLabel={now?.label}
        submitting={working}
        submitDisabled={chosen !== "APPROVE" && !comments.trim()}
        onSubmit={(event) => {
          event.preventDefault();
          void decide();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="bg-decision" className="text-xs font-medium">
            {chosen === "APPROVE" ? "Remarks" : "Reason"}
            {chosen !== "APPROVE" && (
              <span className="ml-0.5 text-rose-500" aria-hidden="true">
                *
              </span>
            )}
          </Label>
          <Textarea
            id="bg-decision"
            value={comments}
            onChange={(event) => setComments(event.target.value)}
          />
        </div>
      </FormDialog>
    </>
  );
}

export type BGDecidedKind = "extensions" | "cancellations" | "amendments";
const DECIDED = {
  extensions: { one: "extension", resource: "Extension & Amendment" },
  amendments: { one: "amendment", resource: "Extension & Amendment" },
  cancellations: { one: "cancellation", resource: "Cancellation & Release" },
} as const;
/** Whether an extension, an amendment or a cancellation waits on the person signed in. */
export function useBGStepApproval() {
  const { actor, may, settings } = useBG();
  return (kind: BGDecidedKind, row: Row) =>
    row.status === "PENDING_APPROVAL" &&
    may("Approve", DECIDED[kind].resource) &&
    (actor.role === "Super Admin" ||
      (isNamed(
        kind === "cancellations"
          ? settings.cancellationApprovers
          : settings.extensionApprovers,
        actor,
      ) &&
        (settings.allowSelfApproval || row.createdBy !== actor.userId)));
}
export function BGStepDecision({
  kind,
  row,
  onDone,
}: {
  kind: BGDecidedKind;
  row: Row;
  onDone: () => void;
}) {
  const { toast } = useToast();
  const { actor, may, settings } = useBG();
  const mine = useBGStepApproval()(kind, row);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const [working, setWorking] = useState(false);
  if (!mine) return null;
  const { one, resource } = DECIDED[kind];
  const decide = async (action: "APPROVE" | "REJECT") => {
    setWorking(true);
    try {
      if (kind === "amendments")
        await decideBGAmendment(row.id, action, reason, {
          actor,
          settings,
          mayApprove: may("Approve", resource),
        });
      else await decideBGStep(kind, row.id, action, reason, actor);
      toast({
        title: `BG ${one} ${action === "APPROVE" ? "approved" : "refused"}`,
        description: row.bgNumber,
      });
      setRefusing(false);
      setReason("");
      onDone();
    } catch (error) {
      toast({
        title: "The decision was not saved",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      setWorking(false);
    }
  };
  return (
    <>
      <Button
        type="button"
        size="sm"
        disabled={working}
        onClick={() => void decide("APPROVE")}
      >
        <Check className="mr-1.5 h-3.5 w-3.5" />
        Approve
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={working}
        onClick={() => setRefusing(true)}
      >
        <X className="mr-1.5 h-3.5 w-3.5" />
        Refuse
      </Button>
      <FormDialog
        open={refusing}
        onOpenChange={(open) => !working && setRefusing(open)}
        size="sm"
        title={`Refuse the ${one} of ${row.bgNumber}`}
        description="The BG goes back to what it was."
        submitLabel="Refuse"
        submitting={working}
        submitDisabled={!reason.trim()}
        onSubmit={(event) => {
          event.preventDefault();
          void decide("REJECT");
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="bg-step-refusal" className="text-xs font-medium">
            Reason
            <span className="ml-0.5 text-rose-500" aria-hidden="true">
              *
            </span>
          </Label>
          <Textarea
            id="bg-step-refusal"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      </FormDialog>
    </>
  );
}
