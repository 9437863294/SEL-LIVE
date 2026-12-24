"use client";

/**
 * The two decisions made about a whole draft: bringing it up to date with the BOQ, and putting it in
 * force. Both say what will change, by name and by number, before anything does.
 */

import { useEffect, useState } from "react";
import { loadBoqGroups, type BaselineData } from "@/components/project-management/controls/baseline-data";
import { SaveFailure, failureMessage } from "@/components/project-management/controls/baseline-frame";
import { FieldFrame } from "@/components/project-management/controls/record-fields";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  baselineApprovalProblems,
  baselineLineLabel,
  planBaselineApproval,
  type BaselineLine,
  type BaselineValueBasis,
  type ProjectBaseline,
} from "@/lib/project-control-baseline";
import { refreshLinesFromBoq, type BoqGroup } from "@/lib/project-control-boq-groups";
import { cn } from "@/lib/utils";

/* ── Putting a draft in force ───────────────────────────────────────────────────────────────── */

const quoted = (baseline: Pick<ProjectBaseline, "label" | "type">): string => `“${baseline.label || baseline.type}”`;

/** What approving this draft does, in full: the person is agreeing to exactly this. */
function approvalWords(draft: ProjectBaseline, supersedes: readonly ProjectBaseline[]): string {
  const after = "Once approved it can no longer be changed; to plan again, copy it into a new draft.";
  if (draft.type === "Tender") {
    return `${quoted(draft)} is kept as the price at the time of the bid. The plan in force does not change. ${after}`;
  }
  const becomes = `${quoted(draft)} becomes the plan this project is measured against, for planned value and earned value alike.`;
  if (!supersedes.length) return `${becomes} ${after}`;
  const names = supersedes.map(quoted).join(" and ");
  return `${becomes} ${names} ${supersedes.length === 1 ? "is" : "are"} superseded: no longer in force, and kept to look back on. ${after}`;
}

export function BaselineApproveDialog({
  open,
  draft,
  data,
  today,
  onOpenChange,
  onApproved,
}: {
  open: boolean;
  draft: ProjectBaseline;
  data: BaselineData;
  today: string;
  onOpenChange: (open: boolean) => void;
  onApproved: (approved: ProjectBaseline) => void;
}) {
  const [date, setDate] = useState(today);
  const [failure, setFailure] = useState("");
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDate(today);
      setFailure("");
    }
  }

  const { supersedes } = planBaselineApproval(draft, data.baselines);
  const problem = baselineApprovalProblems({ ...draft, effectiveFrom: date }, today).find(
    (entry) => entry.field === "effectiveFrom",
  )?.message;

  const approve = async () => {
    setFailure("");
    if (problem) {
      document.getElementById("baseline-in-force-from")?.focus();
      throw new Error(problem);
    }
    try {
      onApproved(await data.approveBaseline(draft, date, supersedes.map((entry) => entry.id)));
    } catch (error) {
      setFailure(failureMessage(error, "Not approved, and nothing has changed. Check your connection and try again."));
      throw error;
    }
  };

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Approve ${quoted(draft)}?`}
      description={approvalWords(draft, supersedes)}
      confirmLabel="Approve"
      onConfirm={approve}
    >
      <FieldFrame
        id="baseline-in-force-from"
        label={draft.type === "Tender" ? "Priced on" : "In force from"}
        required
        error={problem}
      >
        {({ describedBy }) => (
          <Input
            id="baseline-in-force-from"
            type="date"
            value={date}
            max={today}
            onChange={(event) => setDate(event.target.value)}
            aria-required="true"
            aria-describedby={describedBy}
            aria-invalid={Boolean(problem) || undefined}
            className={cn("sm:max-w-[12rem]", problem && "border-rose-500 focus-visible:ring-rose-500")}
          />
        )}
      </FieldFrame>
      <SaveFailure message={failure} />
    </ConfirmDialog>
  );
}

/* ── Following the BOQ ──────────────────────────────────────────────────────────────────────── */

const nameSome = (names: readonly string[]): string =>
  names.length <= 5 ? names.join("; ") : `${names.slice(0, 5).join("; ")} and ${names.length - 5} more`;

const counted = (count: number, one: string, many: string): string =>
  count === 1 ? `1 ${one}` : `${count.toLocaleString("en-IN")} ${many}`;

export function BaselineRefreshDialog({
  open,
  projectId,
  lines,
  basis,
  onOpenChange,
  onApply,
}: {
  open: boolean;
  projectId: string;
  lines: readonly BaselineLine[];
  basis: BaselineValueBasis;
  onOpenChange: (open: boolean) => void;
  /** The draft's lines, brought up to date. */
  onApply: (lines: BaselineLine[]) => void;
}) {
  /** Goes up with every opening and every retry: an answer to an earlier one is dropped. */
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ attempt: number; groups: BoqGroup[] | null } | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setAttempt((count) => count + 1);
  }

  useEffect(() => {
    if (!open) return;
    let stale = false;
    loadBoqGroups(projectId)
      .then((groups) => {
        if (!stale) setRead({ attempt, groups });
      })
      .catch((error: unknown) => {
        console.error("Failed to load the BOQ for a baseline:", error);
        if (!stale) setRead({ attempt, groups: null });
      });
    return () => {
      stale = true;
    };
  }, [attempt, open, projectId]);

  const answer = read?.attempt === attempt ? read : null;
  const result = answer?.groups ? refreshLinesFromBoq(lines, answer.groups, basis) : null;
  const isDifferent = result !== null && JSON.stringify(result.lines) !== JSON.stringify(lines);
  const added = result?.lines.slice(lines.length).map(baselineLineLabel) ?? [];
  const typed =
    result?.lines.filter((line) => line.boqValue !== undefined && line.budgetValue !== line.boqValue).length ?? 0;

  const changes = result
    ? [
        ...(added.length
          ? [`${counted(added.length, "line is", "lines are")} added: ${nameSome(added)}.`]
          : []),
        ...(result.repriced
          ? [`${counted(result.repriced, "budget follows", "budgets follow")} the BOQ’s present value.`]
          : []),
        ...(typed
          ? [
              `${counted(typed, "budget typed by hand stays as it was", "budgets typed by hand stay as they were")} entered.`,
            ]
          : []),
        ...(result.missing.length
          ? [
              `${counted(result.missing.length, "line is", "lines are")} no longer in the BOQ and ${result.missing.length === 1 ? "stays" : "stay"} in the draft: ${nameSome(result.missing)}. Take out what is not planned any more.`,
            ]
          : []),
      ]
    : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={PM_DIALOG.content} minimisable={false}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Bring the draft up to date with the BOQ</DialogTitle>
          <DialogDescription>Dates and spreads you have entered are kept.</DialogDescription>
        </DialogHeader>
        <div className={cn(PM_DIALOG.body, "min-h-[6rem]")}>
          {!answer ? (
            <div className="space-y-2.5" aria-busy="true" aria-label="Reading the BOQ">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="h-4 w-3/5" />
            </div>
          ) : !result ? (
            <PmLoadError
              message="The BOQ could not be read. Check the connection and try again."
              onRetry={() => setAttempt((count) => count + 1)}
            />
          ) : (
            <>
              {isDifferent ? null : (
                <p className="text-sm">The budgets and lines already match the BOQ. There is nothing to bring in.</p>
              )}
              {changes.length ? (
                <ul className="list-disc space-y-1.5 pl-5 text-sm">
                  {changes.map((change) => (
                    <li key={change} className="break-words">
                      {change}
                    </li>
                  ))}
                </ul>
              ) : isDifferent ? (
                <p className="text-sm">The BOQ’s names or line counts have changed. No budget does.</p>
              ) : null}
            </>
          )}
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {result && !isDifferent ? "Close" : "Cancel"}
          </Button>
          {result && !isDifferent ? null : (
            <Button
              type="button"
              disabled={!result}
              onClick={() => {
                if (!result) return;
                onApply(result.lines);
                onOpenChange(false);
              }}
            >
              Update the draft
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
