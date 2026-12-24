"use client";

/**
 * An indent opened under its row: who it waits with and until when, or why it was cancelled, its
 * remark, its items and its approval history. The register and the approval stages show the same.
 */

import { Ban } from "lucide-react";
import { ApprovalTrail } from "@/components/indent/approval-trail";
import { IndentLinesTable } from "@/components/indent/indent-lines-table";
import { ROW_DETAILS } from "@/components/indent/table-parts";
import { WaitingWith } from "@/components/indent/waiting-with";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { canCancelIndent } from "@/lib/project-management-indent-cancel";
import type { IndentItemCheck } from "@/lib/project-management-indent-quantities";
import type { IndentRecord } from "@/lib/project-management-indent-register";
import { endedLine } from "@/lib/project-management-supply-deadline";
import type { User } from "@/lib/types";

export function IndentDetails({
  indent,
  users,
  now,
  checks,
  onCancel,
}: {
  indent: IndentRecord;
  users: readonly User[];
  /** What the deadline is measured from: when the indents were read. */
  now: number;
  /** Shows what each line's BOQ item is up against. */
  checks?: readonly IndentItemCheck[];
  /** Asks to cancel this indent; only for somebody who may. */
  onCancel?: () => void;
}) {
  return (
    <div className={ROW_DETAILS}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 empty:hidden">
        {indent.status === "Submitted" || indent.status === "Cancelled" || indent.remarks ? (
          <div className="min-w-0 flex-1 basis-64 space-y-3">
            {indent.status === "Submitted" ? (
              <WaitingWith
                stage={indent.currentStepName ?? ""}
                assignees={indent.assignees}
                deadline={indent.deadline}
                users={users}
                now={now}
              />
            ) : null}
            {indent.status === "Cancelled" ? (
              <p className="whitespace-pre-wrap break-words text-sm">
                <span className="font-medium">
                  {endedLine("Cancelled", indent.cancelledByName, indent.cancelledAt)}
                </span>
                {indent.cancelledReason ? `: ${indent.cancelledReason}` : ". No reason is on record."}
              </p>
            ) : null}
            {indent.remarks ? (
              <p className="whitespace-pre-wrap break-words text-sm">
                <span className="font-medium">Remarks: </span>
                {indent.remarks}
              </p>
            ) : null}
          </div>
        ) : null}
        {onCancel && canCancelIndent(indent.status) ? (
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-rose-200 text-rose-700 hover:bg-rose-50 hover:text-rose-800"
              onClick={onCancel}
            >
              <Ban className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Cancel indent
            </Button>
            <InfoTip label="About cancelling an indent">
              For material that is no longer needed. The indent stays in the register with the reason, and the BOQ
              quantity it holds becomes free. An RFQ or a purchase order for it has to be closed or cancelled first.
              This button needs the right Indent › Delete.
            </InfoTip>
          </div>
        ) : null}
      </div>
      <IndentLinesTable lines={indent.items} checks={checks} />
      {indent.actionLogs?.length ? (
        <div>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Approval history
          </h3>
          <ApprovalTrail logs={indent.actionLogs} />
        </div>
      ) : null}
    </div>
  );
}
