"use client";

/**
 * What has happened to a record in its approval: one line per action, newest last, with the comment
 * that came with it. Used wherever a request goes through approval stages.
 */

import {
  Ban,
  CheckCircle2,
  History,
  Pencil,
  RotateCcw,
  SendHorizontal,
  UserCheck,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { formatMoment } from "@/lib/project-management-supply-deadline";
import { timestampMillis } from "@/lib/project-management-indent-register";
import type { ActionLog } from "@/lib/types";
import { ASSIGN_ACTION } from "@/lib/workflow-assign";
import { cn } from "@/lib/utils";

const LOOKS: Record<string, { icon: LucideIcon; tone: string; words: string; outcome: string }> = {
  Submitted: { icon: SendHorizontal, tone: "text-sky-600", words: "submitted it for approval", outcome: "Submitted" },
  Edited: { icon: Pencil, tone: "text-slate-500", words: "edited it", outcome: "Edited" },
  Approve: { icon: CheckCircle2, tone: "text-emerald-600", words: "approved", outcome: "Approved" },
  Reject: { icon: XCircle, tone: "text-rose-600", words: "rejected", outcome: "Rejected" },
  "Needs Correction": {
    icon: RotateCcw,
    tone: "text-amber-600",
    words: "sent it back for correction",
    outcome: "Sent back",
  },
  Cancelled: { icon: Ban, tone: "text-rose-600", words: "cancelled it", outcome: "Cancelled" },
  [ASSIGN_ACTION]: { icon: UserCheck, tone: "text-sky-600", words: "assigned it", outcome: "Assigned" },
  // An award request that was sent back, and then its RFQ was closed.
  "RFQ closed": { icon: Ban, tone: "text-slate-500", words: "closed the RFQ", outcome: "RFQ closed" },
};

/** What an action came to, in a word: "Approved", "Sent back". For a printed copy. */
export const approvalOutcome = (action: string): string => LOOKS[action]?.outcome ?? action;

/** Oldest first. */
export const approvalLogsInOrder = (logs: readonly ActionLog[] | undefined): ActionLog[] =>
  [...(logs ?? [])].sort((left, right) => timestampMillis(left.timestamp) - timestampMillis(right.timestamp));

export function ApprovalTrail({ logs, className }: { logs: readonly ActionLog[] | undefined; className?: string }) {
  const entries = approvalLogsInOrder(logs);
  if (!entries.length) return null;
  return (
    <ol className={cn("space-y-2 text-sm", className)}>
      {entries.map((entry) => {
        const look = LOOKS[entry.action];
        const Icon = look?.icon ?? History;
        const at = timestampMillis(entry.timestamp);
        return (
          <li key={`${at}-${entry.userId}-${entry.action}`} className="flex min-w-0 items-start gap-2">
            <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", look?.tone ?? "text-slate-500")} aria-hidden="true" />
            <div className="min-w-0">
              <p className="break-words">
                <span className="font-medium">{entry.userName || "Somebody"}</span> {look?.words ?? entry.action}
                {entry.stepName && entry.stepName !== "Draft" ? ` at ${entry.stepName}` : ""}
                <span className="text-muted-foreground"> · {formatMoment(entry.timestamp)}</span>
              </p>
              {entry.comment ? (
                <p className="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">“{entry.comment}”</p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
