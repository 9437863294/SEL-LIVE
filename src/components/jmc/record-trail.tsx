"use client";

/**
 * Everything done to a certificate, oldest first, as its own history recorded it, and where it is
 * now. JMC and MVAC show it beside a certificate.
 */

import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { formatMoment } from "@/lib/project-management-jmc-desk";

interface TrailLog {
  action?: unknown;
  comment?: unknown;
  userName?: unknown;
  timestamp?: unknown;
  stepName?: unknown;
  attachment?: { name?: unknown; url?: unknown } | null;
}

const text = (value: unknown): string => String(value ?? "").trim();

export function RecordTrail({ logs, now }: { logs: unknown; now?: ReactNode }) {
  const entries = (Array.isArray(logs) ? logs : []).filter(Boolean) as TrailLog[];
  if (!entries.length && !now) {
    return <p className="text-sm text-muted-foreground">Nothing has been recorded for it yet.</p>;
  }
  return (
    <ol className="space-y-3 border-l-2 border-border/60 pl-4 text-sm">
      {entries.map((log, index) => {
        const stage = text(log.stepName);
        const comment = text(log.comment);
        const url = text(log.attachment?.url);
        return (
          // The history is only ever added to, so a position is a stable key.
          <li key={index}>
            <p className="break-words">
              <b className="font-semibold">{text(log.action) || "Changed"}</b>
              {stage && stage !== "Creation" ? ` at ${stage}` : ""} by{" "}
              {text(log.userName) || "someone no longer listed"}
            </p>
            <p className="text-xs text-muted-foreground">{formatMoment(log.timestamp)}</p>
            {comment ? <p className="mt-0.5 whitespace-pre-wrap break-words">{comment}</p> : null}
            {/^https?:/.test(url) ? (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-0.5 inline-flex max-w-full items-center gap-1 font-medium text-violet-700 underline-offset-2 hover:underline"
              >
                <span className="truncate">{text(log.attachment?.name) || "Attached file"}</span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="sr-only">Opens in another tab</span>
              </a>
            ) : null}
          </li>
        );
      })}
      {now ? <li className="break-words text-muted-foreground">{now}</li> : null}
    </ol>
  );
}
