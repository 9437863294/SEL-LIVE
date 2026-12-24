"use client";

/**
 * The question before an RFQ is emailed: to whom, at which address, and who has none.
 *
 * It reads the addresses when it opens, so one just added in Vendor Management is used. Give it a
 * new `key` each time it is asked: it is open from the moment it is mounted.
 */

import { useState } from "react";
import { Loader2, Mail, MailX } from "lucide-react";
import { DialogFailure, DialogWarning, useReturnFocus } from "@/components/indent/dialog-parts";
import { useProjectData } from "@/components/indent/use-project-data";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { loadVendorContacts } from "@/components/rfq/load-rfqs";
import { emailRfq, markRfqSent, sendSummary, type SendResult } from "@/components/rfq/send-rfq";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { failureMessage } from "@/lib/project-management-supply-messages";
import type { Rfq } from "@/lib/rfq";

export interface RfqSent {
  title: string;
  description: string;
  needsAttention: boolean;
  /** How many vendors were emailed; 0 when the RFQ was only marked as sent. */
  emailed: number;
}

export function SendRfqDialog({
  rfq,
  projectId,
  projectName,
  vendors,
  isAgain = false,
  onSent,
  onFailed,
}: {
  rfq: Pick<Rfq, "id" | "rfqNumber" | "rfqDate" | "dueDate" | "remarks" | "items">;
  projectId: string;
  /** The project's name as vendors know it. */
  projectName: string;
  vendors: ReadonlyArray<{ id: string; name: string }>;
  /** The RFQ is out already; this only emails these vendors once more. */
  isAgain?: boolean;
  onSent: (outcome: RfqSent) => void;
  /** It did not go through: the RFQ may have been closed since it was shown. */
  onFailed: () => void;
}) {
  const [isOpen, setIsOpen] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [failure, setFailure] = useState("");
  /** The emails are out and only the RFQ's status is left to save: a second try must not email again. */
  const [sent, setSent] = useState<SendResult | null>(null);
  const returnFocus = useReturnFocus();
  const contacts = useProjectData(rfq.id, () => loadVendorContacts(vendors));

  const reachable = contacts.data?.filter((vendor) => vendor.email) ?? [];
  const withoutEmail = contacts.data?.filter((vendor) => !vendor.email) ?? [];
  const canSend = Boolean(contacts.data) && (reachable.length > 0 || !isAgain);

  const send = async () => {
    if (!contacts.data) return;
    setIsSending(true);
    setFailure("");
    let result = sent;
    try {
      if (!result && reachable.length) {
        result = await emailRfq({ rfq, projectId, projectName, vendors: contacts.data });
        setSent(result);
      }
      if (!isAgain) await markRfqSent(projectId, rfq.id);
    } catch (error) {
      console.error("Failed to send the RFQ:", error);
      const reason = failureMessage(error, "Check the internet and try again.");
      setFailure(result ? `The emails went out, but the RFQ is not marked as sent. ${reason}` : reason);
      setIsSending(false);
      onFailed();
      return;
    }
    setIsSending(false);
    setIsOpen(false);
    onSent(
      result
        ? { title: "RFQ sent", emailed: result.sent.length, ...sendSummary(result, withoutEmail.map(({ name }) => name)) }
        : {
            title: "RFQ marked as sent",
            description: "No email went out. Print the enquiry and give it to the vendors.",
            needsAttention: false,
            emailed: 0,
          },
    );
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => (isSending ? undefined : setIsOpen(open))}>
      <DialogContent className={PM_DIALOG.content} onCloseAutoFocus={returnFocus}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="break-words leading-snug">
            {isAgain ? `Email ${rfq.rfqNumber} again?` : `Send ${rfq.rfqNumber} to its vendors?`}
          </DialogTitle>
          <DialogDescription>
            {isAgain
              ? "These vendors have not quoted yet. Each gets the same email on the company letterhead, with the items and the date quotes are due."
              : "Each vendor gets an email on the company letterhead, with the items and the date quotes are due. No vendor sees who else was asked."}
          </DialogDescription>
        </DialogHeader>

        <div className={PM_DIALOG.body}>
          {contacts.error ? (
            <DialogFailure>
              {`The vendors' email addresses could not be read. ${contacts.error}`}
            </DialogFailure>
          ) : !contacts.data ? (
            <div className="space-y-2" role="status" aria-label="Reading the vendors' email addresses">
              {vendors.map((vendor) => (
                <Skeleton key={vendor.id} className="h-10 rounded-lg" />
              ))}
            </div>
          ) : (
            <ul className="divide-y divide-border/60 rounded-lg border border-border/60 text-sm">
              {contacts.data.map((vendor) => (
                <li key={vendor.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2">
                  <span className="min-w-0 flex-1 basis-[10rem] break-words font-medium">{vendor.name}</span>
                  {vendor.email ? (
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
                      <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="min-w-0 break-all">{vendor.email}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 font-medium text-amber-800">
                      <MailX className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      No email address
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {withoutEmail.length ? (
            <DialogWarning>
              {reachable.length
                ? "Vendors without an email address are not told. Add the address in Vendor Management first, or print the enquiry and give it to them."
                : isAgain
                  ? "None of these vendors has an email address. Add it in Vendor Management, or print the enquiry and give it to them."
                  : "None of these vendors has an email address, so nothing can be emailed. You can print the enquiry, give it to them, and mark the RFQ as sent."}
            </DialogWarning>
          ) : null}
          <DialogFailure>{failure}</DialogFailure>
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={isSending} onClick={() => setIsOpen(false)}>
            Cancel
          </Button>
          {contacts.error ? (
            <Button type="button" disabled={contacts.isReloading} onClick={contacts.reload}>
              {contacts.isReloading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Try again
            </Button>
          ) : (
            <Button type="button" disabled={!canSend || isSending} onClick={() => void send()}>
              {isSending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {sent || (contacts.data && !reachable.length && !isAgain)
                ? "Mark as sent"
                : reachable.length
                  ? `Send to ${reachable.length} vendor${reachable.length === 1 ? "" : "s"}`
                  : "Send"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
