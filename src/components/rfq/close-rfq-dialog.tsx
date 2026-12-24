"use client";

/**
 * Closing an RFQ. It first looks for an award that is still waiting for approval: with one it says
 * whom it waits with, because that has to be decided first; with none it asks for the reason.
 *
 * Give it a new `key` for every RFQ it is asked for: it opens when it is mounted, and stays mounted
 * once closed so that its words do not change while it fades out.
 */

import { useId, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { assigneeLines } from "@/components/indent/approval-support";
import { DialogFailure, DialogLoadFailure, DialogWarning, useReturnFocus } from "@/components/indent/dialog-parts";
import { FormField, focusField } from "@/components/indent/form-field";
import { CELL_LINK } from "@/components/indent/table-parts";
import { useProjectData } from "@/components/indent/use-project-data";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { loadAwardSteps } from "@/components/rfq/load-rfqs";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import {
  RfqAwardWaitingError,
  closedRfqStatus,
  itemsWithoutOrder,
  wentToVendors,
} from "@/lib/project-management-rfq-closing";
import { closeRfq, loadRfqAwardRequests } from "@/lib/project-management-rfq-entries";
import {
  awardsWithoutOrder,
  holdsRfqOpen,
  isAwardInApproval,
  type RfqRecord,
} from "@/lib/project-management-rfq-register";
import { RFQ_ACTIVITY_MODULE, type RfqAwardApproval } from "@/lib/project-management-rfq-workflow";
import { failureMessage } from "@/lib/project-management-supply-messages";
import { formatRupees } from "@/lib/project-management-supply-money";
import { cn } from "@/lib/utils";

/** What closing this RFQ brings about. */
function consequencesOf(rfq: RfqRecord): string {
  const open = itemsWithoutOrder(rfq.items).length;
  const isPartlyAwarded = closedRfqStatus(rfq.items) === "Closed";
  return [
    isPartlyAwarded
      ? "What was ordered from it stays as it is."
      : "Nothing has been awarded on it, so it goes into the register as cancelled.",
    open === 1
      ? `Its ${isPartlyAwarded ? "item without an order" : "item"} can go on another RFQ.`
      : open
        ? `Its ${open} items${isPartlyAwarded ? " without an order" : ""} can go on another RFQ.`
        : "",
    "No more quotes or awards can be entered on it, and it cannot be reopened.",
  ]
    .filter(Boolean)
    .join(" ");
}

const vendorsOf = (awards: readonly RfqAwardApproval[]): string =>
  [...new Set(awards.map((award) => award.vendorName))].join(" and ");

export function CloseRfqDialog({
  projectId,
  projectName,
  rfq,
  rfqHref,
  onDone,
}: {
  projectId: string;
  projectName: string;
  rfq: RfqRecord;
  /** The address of an RFQ page, as the RFQ context gives it. */
  rfqHref: (suffix: string) => string;
  /** The RFQ was closed, or is not as it was shown: read it again. */
  onDone: () => void;
}) {
  const { toast } = useToast();
  const { user, users } = useAuth();
  const returnFocus = useReturnFocus();
  const reasonId = useId();
  const [isOpen, setIsOpen] = useState(true);
  const [reason, setReason] = useState("");
  const [isReasonMissing, setIsReasonMissing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState("");
  /** What the server found when it was asked to close; newer than the check made on opening. */
  const [foundWaiting, setFoundWaiting] = useState<readonly RfqAwardApproval[] | null>(null);

  const check = useProjectData(`${projectId}/${rfq.id}`, async () => {
    const [requests, steps] = await Promise.all([loadRfqAwardRequests(projectId, rfq.id), loadAwardSteps()]);
    return { requests, steps };
  });
  const requests = check.data?.requests ?? [];
  const stageCount = check.data?.steps.length ?? 0;
  const waiting = foundWaiting ?? requests.filter((request) => holdsRfqOpen(request, stageCount));
  const isBlocked = waiting.length > 0;
  const givenUp = awardsWithoutOrder(requests, [rfq]);
  const sentBack = requests.filter((request) => request.status === "Needs Correction");
  const withNobody = requests.filter((request) => isAwardInApproval(request) && !holdsRfqOpen(request, stageCount));

  const confirm = async () => {
    const text = reason.trim();
    if (!text) {
      setIsReasonMissing(true);
      focusField(reasonId);
      return;
    }
    if (!user) {
      setFailure("You have been signed out. Sign in again, then retry.");
      return;
    }
    setIsSaving(true);
    setFailure("");
    let status: string;
    try {
      status = await closeRfq({
        projectId,
        rfqId: rfq.id,
        reason: text,
        stageCount,
        actor: { id: user.id, name: user.name ?? "" },
      });
    } catch (error) {
      if (error instanceof RfqAwardWaitingError) {
        setFoundWaiting(error.awards);
      } else {
        console.error("Failed to close the RFQ:", error);
        setFailure(failureMessage(error, "Check the internet and try again."));
        onDone();
      }
      return;
    } finally {
      setIsSaving(false);
    }

    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: RFQ_ACTIVITY_MODULE,
      action: "Close RFQ",
      recordId: rfq.id,
      recordRef: rfq.rfqNumber,
      details: { rfqNumber: rfq.rfqNumber, project: projectName, status, reason: text },
    });
    toast({
      title: status === "Closed" ? "RFQ closed" : "RFQ cancelled",
      description: `${rfq.rfqNumber} is in the register as ${status.toLowerCase()}. Items without an order can go on another RFQ.`,
    });
    setIsOpen(false);
    onDone();
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => (isSaving ? undefined : setIsOpen(open))}>
      <DialogContent
        className={cn(PM_DIALOG.contentTall, "sm:max-w-lg")}
        onInteractOutside={(event) => {
          // A stray click must not throw away a reason that has been typed.
          if (reason.trim()) event.preventDefault();
        }}
        onCloseAutoFocus={returnFocus}
      >
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="break-words leading-snug">Close {rfq.rfqNumber}?</DialogTitle>
          <DialogDescription>
            {isBlocked ? "It cannot be closed while an award on it is waiting for approval." : consequencesOf(rfq)}
          </DialogDescription>
        </DialogHeader>

        <div className={PM_DIALOG.bodyScroll}>
          {isBlocked ? (
            <>
              <ul className="divide-y divide-border rounded-lg border border-border/60 text-sm">
                {waiting.map((award) => {
                  const step = check.data?.steps[award.currentStepIndex];
                  const people = users.length ? [...new Set(assigneeLines(award.assignees, users))] : [];
                  return (
                    <li key={award.id} className="space-y-1 px-3 py-2">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 break-words font-medium">{award.vendorName}</span>
                        <span className="shrink-0 tabular-nums">{formatRupees(award.totalAmount)}</span>
                      </div>
                      <p className="break-words text-muted-foreground">
                        At{" "}
                        {step ? (
                          <Link href={rfqHref(`stage/${step.id}`)} className={CELL_LINK}>
                            {step.name}
                          </Link>
                        ) : (
                          award.currentStepName
                        )}
                        {people.length ? ", with:" : ""}
                      </p>
                      <ul>
                        {people.map((person) => (
                          <li key={person} className="break-words">
                            {person}
                          </li>
                        ))}
                      </ul>
                    </li>
                  );
                })}
              </ul>
              <DialogWarning>
                Have {waiting.length === 1 ? "this award" : "these awards"} approved or rejected first. The RFQ can be
                closed after that.
              </DialogWarning>
            </>
          ) : check.error && !check.data ? (
            <DialogLoadFailure isRetrying={check.isReloading} onRetry={check.reload}>
              It could not be checked whether an award is waiting for approval. {check.error}
            </DialogLoadFailure>
          ) : (
            <>
              {givenUp.length ? (
                <DialogWarning>
                  The award to {vendorsOf(givenUp)} is approved, but nothing has been ordered for it. Closing the RFQ
                  gives that award up.
                </DialogWarning>
              ) : null}
              {sentBack.length ? (
                <DialogWarning>
                  The award to {vendorsOf(sentBack)} was sent back for correction. That request ends with the RFQ.
                </DialogWarning>
              ) : null}
              {withNobody.length ? (
                <DialogWarning>
                  The award to {vendorsOf(withNobody)} is waiting for approval, but nobody is set to decide on it. That
                  request ends with the RFQ.
                </DialogWarning>
              ) : null}
              {wentToVendors(rfq) && rfq.vendorIds.length ? (
                <DialogWarning>
                  Its vendors get no email about this. Tell the ones who may still be working on a quote.
                </DialogWarning>
              ) : null}
              <FormField
                id={reasonId}
                setting={{ label: "Reason", required: true }}
                error={isReasonMissing ? "Say why the RFQ is closed." : ""}
              >
                {(control) => (
                  <Textarea
                    {...control}
                    rows={3}
                    maxLength={500}
                    value={reason}
                    disabled={isSaving}
                    onChange={(event) => {
                      setReason(event.target.value);
                      setIsReasonMissing(false);
                    }}
                  />
                )}
              </FormField>
              {!check.data ? (
                <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                  Checking the awards…
                </p>
              ) : null}
              <DialogFailure>{failure}</DialogFailure>
            </>
          )}
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={isSaving} onClick={() => setIsOpen(false)}>
            Keep it open
          </Button>
          {isBlocked ? null : (
            <Button
              type="button"
              variant="destructive"
              disabled={isSaving || !check.data}
              onClick={() => void confirm()}
            >
              {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Close RFQ
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
