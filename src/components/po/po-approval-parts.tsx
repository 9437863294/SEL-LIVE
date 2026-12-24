"use client";

/** What a request to issue a purchase order asks to have accepted, and what was decided on it. */

import { ApprovalTrail } from "@/components/indent/approval-trail";
import { formatMoment } from "@/lib/project-management-po-register";
import {
  PO_REQUEST_LOG,
  type PoIssueApproval,
  type PoIssueException,
} from "@/lib/project-management-po-workflow";
import { cn } from "@/lib/utils";

const EXCEPTION_WORDS: Record<PoIssueException["kind"], string> = {
  "flow-down": "weaker than the client's contract",
  commitment: "ordered above its BOQ value",
};

export function PoExceptions({
  exceptions,
  reason,
  className,
}: {
  exceptions: readonly PoIssueException[] | undefined;
  /** Why the buyer wants to go ahead with them. */
  reason?: string;
  className?: string;
}) {
  if (!exceptions?.length) return null;
  return (
    <div
      className={cn(
        "min-w-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900",
        className,
      )}
    >
      <p className="font-medium">{exceptions.length === 1 ? "1 exception" : `${exceptions.length} exceptions`} to accept</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {exceptions.map((exception) => (
          <li key={`${exception.kind} ${exception.label}`} className="break-words">
            <span className="font-medium">{exception.label}</span>: {EXCEPTION_WORDS[exception.kind] ?? "to confirm"}.
            {exception.detail ? ` ${exception.detail}.` : ""}
          </li>
        ))}
      </ul>
      {reason ? (
        <p className="mt-1.5 whitespace-pre-line break-words">
          <span className="font-medium">Reason given:</span> {reason}
        </p>
      ) : null}
    </div>
  );
}

/** How the history says what was done to a request beside the reviewers' actions, after the name. */
const LOG_WORDS: Record<string, string> = {
  [PO_REQUEST_LOG.sentAgain]: "sent it for approval again",
  [PO_REQUEST_LOG.cancelled]: "cancelled the order",
  [PO_REQUEST_LOG.deleted]: "deleted the order",
};

/** One request from start to end: its exceptions, then who sent it and what each reviewer did. */
export function PoIssueRequestDetails({ request }: { request: PoIssueApproval }) {
  const sentAt = formatMoment(request.createdAt);
  return (
    <div className="min-w-0 space-y-2.5">
      <PoExceptions exceptions={request.exceptions} reason={request.overrideReason} />
      <p className="break-words text-sm">
        Sent by <span className="font-medium">{request.requestedByName || "somebody"}</span>
        {sentAt ? <span className="text-muted-foreground"> · {sentAt}</span> : null}
      </p>
      <ApprovalTrail logs={request.actionLogs?.map((log) => ({ ...log, action: LOG_WORDS[log.action] ?? log.action }))} />
    </div>
  );
}
