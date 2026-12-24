"use client";

/**
 * Cancelling an indent. It first looks for an RFQ or a purchase order that still buys for the indent:
 * with one it names them, because those have to end first; with none it asks for the reason.
 *
 * Give it a new `key` for every indent it is asked for: it opens when it is mounted, and stays
 * mounted once closed so that its words do not change while it fades out.
 */

import { useId, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { DialogFailure, DialogLoadFailure, DialogWarning, useReturnFocus } from "@/components/indent/dialog-parts";
import { FormField, focusField } from "@/components/indent/form-field";
import { CELL_LINK } from "@/components/indent/table-parts";
import { useProjectData } from "@/components/indent/use-project-data";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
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
import { useAuthorization } from "@/hooks/useAuthorization";
import { logUserActivity } from "@/lib/activity-logger";
import { IndentHeldError, type IndentHold } from "@/lib/project-management-indent-cancel";
import { cancelIndent, loadIndentHolds } from "@/lib/project-management-indent-entries";
import type { IndentRecord } from "@/lib/project-management-indent-register";
import { INDENT_ACTIVITY_MODULE, indentReservesQuantity } from "@/lib/project-management-indent-workflow";
import { failureMessage } from "@/lib/project-management-supply-messages";
import { PO_PERMISSION_RESOURCE } from "@/lib/purchase-orders";
import { RFQ_PERMISSION_RESOURCE } from "@/lib/rfq";
import { cn } from "@/lib/utils";

const HOLD_LINKS = {
  rfq: { path: "/project-management/rfq", resource: RFQ_PERMISSION_RESOURCE, name: "RFQ" },
  order: { path: "/project-management/purchase-orders", resource: PO_PERMISSION_RESOURCE, name: "Purchase order" },
} as const;

/** What cancelling this indent brings about. */
const consequencesOf = (indent: IndentRecord): string =>
  [
    indent.status === "Submitted" && indent.workflowEnrolled
      ? "Its approval ends, so nobody has to decide on it any more."
      : "",
    indentReservesQuantity(indent) ? "The BOQ quantity it holds becomes free again." : "",
    "It stays in the register as cancelled, with the reason, and cannot be reopened.",
  ]
    .filter(Boolean)
    .join(" ");

export function CancelIndentDialog({
  projectId,
  projectName,
  mappingId,
  indent,
  onDone,
}: {
  projectId: string;
  projectName: string;
  mappingId: string;
  indent: IndentRecord;
  /** The indent was cancelled, or is not as it was shown: read it again. */
  onDone: () => void;
}) {
  const { toast } = useToast();
  const { user } = useAuth();
  const { can } = useAuthorization();
  const returnFocus = useReturnFocus();
  const reasonId = useId();
  const [isOpen, setIsOpen] = useState(true);
  const [reason, setReason] = useState("");
  const [isReasonMissing, setIsReasonMissing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState("");
  /** What the server found when it was asked to cancel; newer than the check made on opening. */
  const [foundHolds, setFoundHolds] = useState<readonly IndentHold[] | null>(null);

  const check = useProjectData(`${projectId}/${indent.id}`, () => loadIndentHolds(projectId, indent.id));
  const holds = foundHolds ?? check.data;
  const isHeld = Boolean(holds?.length);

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
    try {
      await cancelIndent({
        projectId,
        indentId: indent.id,
        reason: text,
        actor: { id: user.id, name: user.name ?? "" },
      });
    } catch (error) {
      if (error instanceof IndentHeldError) {
        setFoundHolds(error.holds);
      } else {
        console.error("Failed to cancel the indent:", error);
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
      module: INDENT_ACTIVITY_MODULE,
      action: "Cancel Indent",
      recordId: indent.id,
      recordRef: indent.indentNumber,
      details: { indentNumber: indent.indentNumber, project: projectName, reason: text },
    });
    toast({
      title: "Indent cancelled",
      description: `${indent.indentNumber} ${
        indentReservesQuantity(indent) ? "no longer holds any BOQ quantity" : "is in the register as cancelled"
      }.`,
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
          <DialogTitle className="break-words leading-snug">Cancel {indent.indentNumber}?</DialogTitle>
          <DialogDescription>
            {isHeld ? "It cannot be cancelled while something is being bought for it." : consequencesOf(indent)}
          </DialogDescription>
        </DialogHeader>

        <div className={PM_DIALOG.bodyScroll}>
          {holds && isHeld ? (
            <>
              <ul className="divide-y divide-border rounded-lg border border-border/60 text-sm">
                {holds.map((hold) => {
                  const { path, resource, name } = HOLD_LINKS[hold.kind];
                  return (
                    <li key={hold.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
                      <span className="min-w-0 break-words">
                        {/* RFQ numbers begin with "RFQ" themselves. */}
                        {hold.kind === "rfq" && /^rfq/i.test(hold.number) ? null : (
                          <span className="text-muted-foreground">{name} </span>
                        )}
                        {can("View", resource) ? (
                          <Link
                            href={`${path}/${hold.id}?project=${encodeURIComponent(mappingId)}`}
                            className={CELL_LINK}
                          >
                            {hold.number}
                          </Link>
                        ) : (
                          <span className="font-medium">{hold.number}</span>
                        )}
                      </span>
                      <span className="text-muted-foreground">{hold.status}</span>
                    </li>
                  );
                })}
              </ul>
              <DialogWarning>
                Close the RFQ or cancel the purchase order first. The indent can be cancelled after that.
              </DialogWarning>
            </>
          ) : check.error && !holds ? (
            <DialogLoadFailure isRetrying={check.isReloading} onRetry={check.reload}>
              It could not be checked whether an RFQ or a purchase order is for this indent. {check.error}
            </DialogLoadFailure>
          ) : (
            <>
              <FormField
                id={reasonId}
                setting={{ label: "Reason", required: true }}
                error={isReasonMissing ? "Say why the indent is cancelled." : ""}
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
              {!holds ? (
                <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                  Checking the RFQs and purchase orders…
                </p>
              ) : null}
              <DialogFailure>{failure}</DialogFailure>
            </>
          )}
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={isSaving} onClick={() => setIsOpen(false)}>
            {isHeld ? "Close" : "Keep it"}
          </Button>
          {isHeld ? null : (
            <Button
              type="button"
              variant="destructive"
              disabled={isSaving || !holds}
              onClick={() => void confirm()}
            >
              {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Cancel indent
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
