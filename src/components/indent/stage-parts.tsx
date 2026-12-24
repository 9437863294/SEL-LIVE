"use client";

/**
 * What an Indent stage and an RFQ award stage share: what the stage asks for, and the question put
 * before an action is taken.
 */

import { useId, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { DialogFailure, DialogWarning, useReturnFocus } from "@/components/indent/dialog-parts";
import { FieldError, INVALID_CONTROL, focusField } from "@/components/indent/form-field";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { InfoTip } from "@/components/shared/info-tip";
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
import { deadlineState, formatMoment } from "@/lib/project-management-supply-deadline";
import { failureMessage } from "@/lib/project-management-supply-messages";
import type { WorkflowStep } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * The stage's own instruction, how long it is given and where an approval goes next. What each
 * action does is behind the tip, and said again in the question that follows it.
 */
export function StageBrief({
  step,
  index,
  steps,
  fallback,
  afterLast,
  effects,
}: {
  step: WorkflowStep;
  /** The stage's place in `steps`, from 0. */
  index: number;
  steps: readonly WorkflowStep[];
  /** What to do here, for a stage set up without instructions. */
  fallback: string;
  /** What an approval at the last stage brings. */
  afterLast: string;
  effects: ReadonlyArray<{ name: string; effect: string }>;
}) {
  const hours = Number(step.tat) || 0;
  const facts = [
    { label: "Stage", value: `${index + 1} of ${steps.length}` },
    { label: "Time allowed", value: hours > 0 ? `${hours} working hour${hours === 1 ? "" : "s"}` : "Not set" },
    { label: "After approval", value: steps[index + 1]?.name ?? afterLast },
  ];
  return (
    <section
      aria-label="What this stage asks for"
      className="flex flex-col gap-3 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:px-5 lg:flex-row lg:items-start lg:gap-8"
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <h2 className="text-sm font-semibold">What to do here</h2>
          {effects.length ? (
            <InfoTip label="What each action does">
              <ul className="space-y-1.5">
                {effects.map(({ name, effect }) => (
                  <li key={name}>
                    <span className="font-semibold">{name}:</span> {effect}
                  </li>
                ))}
              </ul>
            </InfoTip>
          ) : null}
        </div>
        <p className="mt-1 max-w-3xl whitespace-pre-wrap break-words text-sm text-muted-foreground">
          {step.description?.trim() || fallback}
        </p>
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm lg:shrink-0">
        {facts.map(({ label, value }) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="max-w-[16rem] truncate font-medium" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** How long the approver still has: red once the time is up, amber on the last day. */
export function TimeLeft({
  deadline,
  now,
}: {
  deadline: unknown;
  /** What it is measured from: when the record was read. */
  now: number;
}) {
  const due = deadlineState(deadline, now);
  if (!due) return <span className="text-muted-foreground max-sm:text-sm">No deadline</span>;
  return (
    <span
      className={cn(
        "max-sm:text-sm",
        due.isOverdue ? "font-medium text-rose-700" : due.isSoon && "font-medium text-amber-800",
      )}
      title={`Due ${formatMoment(deadline)}`}
    >
      {due.text}
    </span>
  );
}

export interface StageQuestion {
  title: string;
  /** What happens when it is confirmed. */
  consequence: string;
  facts: ReadonlyArray<{ label: string; value: string }>;
  /** What the reviewer should look at first. */
  warning?: string | readonly string[];
  /** The figures behind the warning. */
  evidence?: ReactNode;
  /**
   * Words and figures for a refusal that is about the record itself, shown in place of the warning
   * and its figures, which it has overtaken. Null for any other failure.
   */
  refusal?: (error: unknown) => { message: string; evidence: ReactNode } | null;
  confirmLabel: string;
  requiresComment: boolean;
  /** Shown while the comment is empty and not required: what is lost without one. */
  commentAdvice?: string;
  destructive?: boolean;
  /** Rejects with what went wrong; the question then stays open with the comment in it. */
  onConfirm: (comment: string) => Promise<void>;
}

/**
 * The question itself. Give it a new `key` for every question asked: it opens when it is mounted,
 * and stays mounted once closed so that its words do not change while it fades out.
 */
export function StageActionDialog({ question }: { question: StageQuestion }) {
  const [isOpen, setIsOpen] = useState(true);
  const [comment, setComment] = useState("");
  const [isCommentMissing, setIsCommentMissing] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [failure, setFailure] = useState<{ message: string; evidence?: ReactNode } | null>(null);
  const returnFocus = useReturnFocus();
  const commentId = useId();
  const noteId = `${commentId}-note`;
  const advice = !question.requiresComment && !comment.trim() ? question.commentAdvice : undefined;

  const confirm = async () => {
    const text = comment.trim();
    if (question.requiresComment && !text) {
      setIsCommentMissing(true);
      focusField(commentId);
      return;
    }
    setIsRunning(true);
    setFailure(null);
    try {
      await question.onConfirm(text);
      setIsOpen(false);
    } catch (error) {
      console.error("The approval action did not go through:", error);
      setFailure(
        question.refusal?.(error) ?? { message: failureMessage(error, "Check the internet and try again.") },
      );
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => (isRunning ? undefined : setIsOpen(open))}>
      <DialogContent
        className={cn(PM_DIALOG.contentTall, "sm:max-w-lg")}
        onInteractOutside={(event) => {
          // A stray click must not throw away a comment that has been typed.
          if (comment.trim()) event.preventDefault();
        }}
        onCloseAutoFocus={returnFocus}
      >
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="break-words leading-snug">{question.title}</DialogTitle>
          <DialogDescription>{question.consequence}</DialogDescription>
        </DialogHeader>

        <div className={PM_DIALOG.bodyScroll}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            {question.facts.map(({ label, value }) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="break-words font-medium">{value}</dd>
              </div>
            ))}
          </dl>

          {failure?.evidence ? null : (
            <>
              {[question.warning ?? []].flat().map((warning) => (
                <DialogWarning key={warning}>{warning}</DialogWarning>
              ))}
              {question.evidence}
            </>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={commentId}>
              Comment
              {question.requiresComment ? (
                <span className="text-rose-600" aria-hidden="true">
                  {" "}
                  *
                </span>
              ) : (
                <span className="font-normal text-muted-foreground"> (optional)</span>
              )}
            </Label>
            <Textarea
              id={commentId}
              rows={3}
              value={comment}
              disabled={isRunning}
              aria-required={question.requiresComment || undefined}
              aria-invalid={isCommentMissing || undefined}
              aria-describedby={isCommentMissing || advice ? noteId : undefined}
              className={isCommentMissing ? INVALID_CONTROL : undefined}
              onChange={(event) => {
                setComment(event.target.value);
                setIsCommentMissing(false);
              }}
            />
            {isCommentMissing ? (
              <FieldError id={noteId}>This stage asks for a comment with this action.</FieldError>
            ) : advice ? (
              <p id={noteId} className="text-xs text-amber-800">
                {advice}
              </p>
            ) : null}
          </div>

          <DialogFailure>{failure?.message}</DialogFailure>
          {failure?.evidence}
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={isRunning} onClick={() => setIsOpen(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={question.destructive ? "destructive" : "default"}
            disabled={isRunning}
            onClick={() => void confirm()}
          >
            {isRunning ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {question.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
