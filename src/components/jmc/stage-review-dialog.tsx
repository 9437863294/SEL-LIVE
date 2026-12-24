"use client";

/**
 * Where a person at a workflow stage decides: the record on one side, what they may do about it on
 * the other with what each choice leads to, and the comment that goes with it. JMC, MVAC and Survey
 * all decide here.
 *
 * It stays open, with everything typed still in it, until the decision has been saved; while it is
 * being saved it cannot be closed or sent twice.
 */

import { useId, useRef, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { DialogFailure } from "@/components/jmc/dialog-failure";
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
import { readableFailure } from "@/lib/project-management-jmc-desk";
import { cn } from "@/lib/utils";

export interface ReviewChoice {
  name: string;
  /** What choosing it leads to, in a sentence. */
  effect: string;
  requiresComment?: boolean;
  /** It ends the record's run. */
  isStop?: boolean;
  /** It opens a form of its own, which asks for the rest. */
  opensForm?: boolean;
}

export function StageReviewDialog({
  title,
  description,
  choices,
  children,
  renderFields,
  fieldProblem,
  isFilled = false,
  onConfirm,
  onClose,
}: {
  title: string;
  description?: string;
  choices: readonly ReviewChoice[];
  /** The record, with everything needed to decide. */
  children: ReactNode;
  /** What else a choice asks for: the day it was completed. */
  renderFields?: (choice: ReviewChoice, isBusy: boolean) => ReactNode;
  /** What is wrong with those fields, or "". */
  fieldProblem?: (choice: ReviewChoice) => string;
  /** Something is in those fields, so a stray tap beside the dialog must not close it. */
  isFilled?: boolean;
  /** Saves the decision and closes the dialog. When it throws, the dialog stays and says why. */
  onConfirm: (choice: ReviewChoice, comment: string) => Promise<void>;
  onClose: () => void;
}) {
  const id = useId();
  const [chosen, setChosen] = useState(choices.length === 1 ? choices[0].name : "");
  const [comment, setComment] = useState("");
  const [problem, setProblem] = useState("");
  const [failure, setFailure] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const busyRef = useRef(false);
  const decisionRef = useRef<HTMLDivElement>(null);
  const choice = choices.find((entry) => entry.name === chosen) ?? null;

  const confirm = async () => {
    if (busyRef.current) return;
    setFailure("");
    if (!choice) {
      setProblem("Choose what you decide first.");
      decisionRef.current?.scrollIntoView({ block: "center" });
      return;
    }
    if (!choice.opensForm) {
      const wrong =
        choice.requiresComment && !comment.trim()
          ? "Write a comment: this stage asks for one."
          : (fieldProblem?.(choice) ?? "");
      setProblem(wrong);
      if (wrong) {
        decisionRef.current?.scrollIntoView({ block: "center" });
        return;
      }
    }
    busyRef.current = true;
    setIsBusy(true);
    try {
      await onConfirm(choice, comment.trim());
    } catch (error) {
      console.error(`The review could not be saved (${choice.name}):`, error);
      setFailure(readableFailure(error, "Your decision could not be saved. Try again."));
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (!open && !busyRef.current ? onClose() : undefined)}>
      <DialogContent
        className={cn(PM_DIALOG.contentTall, "xl:max-w-6xl")}
        onInteractOutside={(event) => {
          // A stray tap beside the dialog must not throw a written comment away.
          if (comment.trim() || isFilled || isBusy) event.preventDefault();
        }}
      >
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="break-words pr-8 leading-snug">{title}</DialogTitle>
          <DialogDescription className={cn("line-clamp-3", !description && "sr-only")} title={description}>
            {description || "The record, and what you can do about it."}
          </DialogDescription>
        </DialogHeader>

        <div
          className={cn(
            PM_DIALOG.bodyScroll,
            // Holds what is placed absolutely inside it (hidden inputs, screen-reader text): those would
            // otherwise lengthen the dialog itself, which then slides its header off a phone.
            "relative lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-6 lg:space-y-0",
          )}
        >
          <div className="min-w-0 space-y-5">{children}</div>

          <div
            ref={decisionRef}
            className="space-y-4 border-t border-border/60 pt-4 lg:sticky lg:top-0 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0"
          >
            <fieldset disabled={isBusy} className="space-y-2">
              <legend className="mb-2 text-sm font-semibold">What do you decide?</legend>
              {choices.map((entry) => {
                const isChosen = entry.name === chosen;
                return (
                  <label
                    key={entry.name}
                    className={cn(
                      "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors",
                      isChosen ? "border-violet-600 bg-violet-50" : "border-border/60 hover:bg-muted/40",
                    )}
                  >
                    <input
                      type="radio"
                      name={`${id}-choice`}
                      value={entry.name}
                      checked={isChosen}
                      onChange={() => {
                        setChosen(entry.name);
                        setProblem("");
                      }}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-violet-600"
                    />
                    <span className="min-w-0 text-sm">
                      <span className="block font-medium">{entry.name}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{entry.effect}</span>
                    </span>
                  </label>
                );
              })}
            </fieldset>

            {choice && !choice.opensForm ? (
              <>
                {renderFields?.(choice, isBusy)}
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-comment`}>
                    Comment
                    {choice.requiresComment ? (
                      <span className="text-rose-600" aria-hidden="true">
                        {" "}
                        *
                      </span>
                    ) : (
                      <span className="font-normal text-muted-foreground"> (optional)</span>
                    )}
                  </Label>
                  <Textarea
                    id={`${id}-comment`}
                    rows={3}
                    value={comment}
                    disabled={isBusy}
                    required={choice.requiresComment}
                    placeholder={
                      choice.name === "Approve" || choice.name === "Complete" || choice.name === "Verified"
                        ? undefined
                        : "Say what is wrong and what has to be done"
                    }
                    onChange={(event) => {
                      setComment(event.target.value);
                      setProblem("");
                    }}
                  />
                </div>
              </>
            ) : null}
          </div>
        </div>

        {problem || failure ? <DialogFailure>{failure || problem}</DialogFailure> : null}
        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={isBusy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={choice?.isStop ? "destructive" : "default"}
            disabled={isBusy}
            onClick={() => void confirm()}
          >
            {isBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {isBusy ? "Saving…" : !choice ? "Confirm" : choice.opensForm ? "Continue" : choice.name}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
