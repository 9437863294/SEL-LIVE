"use client";

/**
 * What a Project Management page shows when it cannot show its content: no access, no project open,
 * or a load that failed. One look for all three, where every page used to carry its own card.
 *
 * Content only — the page keeps its own `<main>` (or `PmContent`) and its `PageHeader`.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { AlertCircle, FolderOpen, Loader2, RefreshCw, ShieldAlert, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const TONES = {
  danger: "bg-rose-50 text-rose-600",
  info: "bg-violet-50 text-violet-700",
} as const;

export function PmStateCard({
  icon: Icon,
  tone = "info",
  title,
  text,
  action,
  className,
}: {
  icon: LucideIcon;
  tone?: keyof typeof TONES;
  title: string;
  text?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "flex flex-col items-center gap-2 rounded-2xl border border-border/60 bg-card px-5 py-10 text-center shadow-sm sm:py-14",
        className,
      )}
    >
      <span className={cn("flex h-14 w-14 items-center justify-center rounded-2xl", TONES[tone])} aria-hidden="true">
        <Icon className="h-7 w-7" />
      </span>
      <h2 className="mt-1 text-base font-bold">{title}</h2>
      {text ? <div className="max-w-md text-sm text-muted-foreground">{text}</div> : null}
      {action ? <div className="mt-3 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </section>
  );
}

/** `what` completes "You do not have permission to …": "view purchase orders". */
export function PmAccessDenied({ what }: { what: string }) {
  return (
    <PmStateCard
      icon={ShieldAlert}
      tone="danger"
      title="Access denied"
      text={`You do not have permission to ${what}. Ask an administrator to give you access.`}
    />
  );
}

/** `what` completes "Choose a project to …": "see its purchase orders". */
export function PmSelectProject({ what }: { what: string }) {
  return (
    <PmStateCard
      icon={FolderOpen}
      title="Select a project first"
      text={`Choose a project to ${what}.`}
      action={
        <Button asChild>
          <Link href="/project-management">Select project</Link>
        </Button>
      }
    />
  );
}

/**
 * A load that failed, on one line above whatever is still on screen — or alone, in place of an
 * empty register, so a failed read is never taken for "nothing here".
 */
export function PmLoadError({
  message,
  onRetry,
  retrying = false,
  className,
}: {
  message: string;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800",
        className,
      )}
    >
      <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 basis-[12rem]">{message}</span>
      {onRetry ? (
        <Button type="button" variant="outline" size="sm" className="bg-card" disabled={retrying} onClick={onRetry}>
          {retrying ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          )}
          Try again
        </Button>
      ) : null}
    </div>
  );
}
