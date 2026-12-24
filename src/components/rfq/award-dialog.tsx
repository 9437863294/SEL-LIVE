"use client";

/**
 * The question before an award: what goes to whom, for how much, and what happens next. An award
 * cannot be taken back from here, so everything worth a second look is said before it is made.
 *
 * Give it a new `key` each time it is asked: it is open from the moment it is mounted, and keeps the
 * awards it was asked about. Vendors are awarded one after another; when one fails, the others stay
 * done and only that one is left to try again.
 */

import { useState } from "react";
import { Loader2, Trophy } from "lucide-react";
import { DialogFailure, DialogWarning, useReturnFocus } from "@/components/indent/dialog-parts";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AwardGroup } from "@/lib/project-management-rfq-awards";
import { failureMessage } from "@/lib/project-management-supply-messages";
import { formatRupees } from "@/lib/project-management-supply-money";
import { cn } from "@/lib/utils";

export interface AwardToConfirm {
  group: AwardGroup;
  /** What to look at before awarding this vendor. */
  warnings: string[];
  /** Some items go to this vendor although another asked less. */
  isAboveLowest: boolean;
}

const counted = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

export function AwardDialog({
  rfqNumber,
  awards,
  firstStage,
  onAward,
  onFinished,
}: {
  rfqNumber: string;
  awards: readonly AwardToConfirm[];
  /** The first approval stage, or empty when an award orders at once. */
  firstStage: string;
  /** Makes one vendor's award; rejects with what went wrong. */
  onAward: (group: AwardGroup, note: string) => Promise<void>;
  /** After every try, whatever came of it: how many awards were made. */
  onFinished: (made: number) => void;
}) {
  const [left, setLeft] = useState<readonly AwardToConfirm[]>(awards);
  const [note, setNote] = useState("");
  const [isOpen, setIsOpen] = useState(true);
  const [isRunning, setIsRunning] = useState(false);
  const [failure, setFailure] = useState("");
  const returnFocus = useReturnFocus();

  const itemCount = left.reduce((sum, { group }) => sum + group.items.length, 0);
  const needsReason = Boolean(firstStage) && !note.trim() && left.some((award) => award.isAboveLowest);

  const confirm = async () => {
    setIsRunning(true);
    setFailure("");
    const failed: AwardToConfirm[] = [];
    const reasons: string[] = [];
    for (const award of left) {
      try {
        await onAward(award.group, note.trim());
      } catch (error) {
        console.error("An award was not made:", error);
        failed.push(award);
        reasons.push(
          `${award.group.vendorName}: ${failureMessage(error, "Check the internet and try again.")}`,
        );
      }
    }
    const made = left.length - failed.length;
    setIsRunning(false);
    if (failed.length) {
      setLeft(failed);
      setFailure(
        [
          `${failed.length === 1 ? "This award was not made." : "These awards were not made."}${
            made ? ` ${counted(made, "other")} went through.` : ""
          }`,
          ...reasons,
        ].join("\n"),
      );
    } else {
      setIsOpen(false);
    }
    onFinished(made);
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => (isRunning ? undefined : setIsOpen(open))}>
      <DialogContent
        className={cn(PM_DIALOG.contentTall, "sm:max-w-xl")}
        onInteractOutside={(event) => {
          // A stray click must not throw away a note that has been typed.
          if (note.trim()) event.preventDefault();
        }}
        onCloseAutoFocus={returnFocus}
      >
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="break-words leading-snug">
            {firstStage
              ? `Send ${counted(left.length, "award")} for approval?`
              : `Award ${counted(itemCount, "item")} of ${rfqNumber}?`}
          </DialogTitle>
          <DialogDescription>
            {firstStage
              ? `Each vendor's award goes to ${firstStage}. Once the last stage approves it, a draft purchase order is made and the items can no longer go to another vendor.`
              : `A draft purchase order is made for each vendor now, and the items can no longer go to another vendor. This cannot be undone here.`}
          </DialogDescription>
        </DialogHeader>

        <div className={PM_DIALOG.bodyScroll}>
          <ul className="space-y-2.5">
            {left.map(({ group, warnings }) => (
              <li key={group.vendorId} className="space-y-2 rounded-lg border border-border/60 p-3">
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0 break-words font-medium">{group.vendorName}</span>
                  <span className="shrink-0 font-semibold tabular-nums">
                    {formatRupees(group.items.reduce((sum, item) => sum + item.amount, 0))}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">
                  {group.items.length === 1
                    ? group.items[0]?.description || "1 item"
                    : counted(group.items.length, "item")}
                </p>
                {warnings.map((warning) => (
                  <DialogWarning key={warning}>{warning}</DialogWarning>
                ))}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            The value is quantity × rate. The discount, freight, GST and payment terms of the quote go on the draft
            purchase order with it, where they can still be changed before it is issued.
          </p>

          {firstStage ? (
            <div className="space-y-1.5">
              <Label htmlFor="award-note">
                Note for the approver <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Textarea
                id="award-note"
                rows={2}
                value={note}
                disabled={isRunning}
                aria-describedby={needsReason ? "award-note-advice" : undefined}
                onChange={(event) => setNote(event.target.value)}
              />
              {needsReason ? (
                <p id="award-note-advice" className="text-xs text-amber-800">
                  Say why the lowest rate was not taken. The approver will ask.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        {failure ? (
          <div className="sm:shrink-0">
            <DialogFailure>{failure}</DialogFailure>
          </div>
        ) : null}

        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={isRunning} onClick={() => setIsOpen(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={isRunning} onClick={() => void confirm()}>
            {isRunning ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Trophy className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            {firstStage ? "Send for approval" : `Create ${counted(left.length, "order")}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
