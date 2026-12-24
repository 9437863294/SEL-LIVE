"use client";

/**
 * What every Purchase Order screen shows before its own content: an outline while the project and the
 * person's access are being worked out, the module's cards when there is no access or no project, and
 * a retry when the project could not be read.
 *
 * The screen's own part goes in as `children`, which mounts only once all of that is settled — so it
 * never loads for somebody without access, and always has a project to work on.
 */

import type { ReactNode } from "react";
import { PoPageShell } from "@/components/po/po-page-shell";
import type { PmPoContextState } from "@/components/po/use-po-host-context";
import {
  PmAccessDenied,
  PmLoadError,
  PmSelectProject,
} from "@/components/project-management/pm-page-states";
import { Skeleton } from "@/components/ui/skeleton";

export function PoScreen({
  header,
  isAuthLoading,
  allowed,
  what,
  project,
  skeleton,
  children,
}: {
  /** The page's `PageHeader`, so the title is there from the start. */
  header: ReactNode;
  isAuthLoading: boolean;
  allowed: boolean;
  /** Completes "You do not have permission to …" and "Choose a project to …". */
  what: string;
  project: Pick<PmPoContextState, "isResolving" | "notFound" | "failed" | "retry">;
  skeleton: ReactNode;
  children: ReactNode;
}) {
  if (!isAuthLoading && allowed && !project.isResolving && !project.notFound) return <>{children}</>;

  let state = skeleton;
  if (!isAuthLoading && !allowed) state = <PmAccessDenied what={what} />;
  else if (!isAuthLoading && project.failed) {
    state = (
      <PmLoadError
        message="The project could not be read. Check the internet and try again."
        onRetry={project.retry}
      />
    );
  } else if (!isAuthLoading && !project.isResolving && project.notFound) state = <PmSelectProject what={what} />;

  return (
    <PoPageShell>
      {header}
      {state}
    </PoPageShell>
  );
}

/** A register in outline: its figures, its filter line, its rows. */
export function PoListSkeleton({ rows = 8, figures = true }: { rows?: number; figures?: boolean }) {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      {figures ? <Skeleton className="h-[7.5rem] w-full rounded-2xl sm:h-[4.25rem]" /> : null}
      <div className="flex gap-2">
        <Skeleton className="h-10 flex-1 sm:w-64 sm:flex-none" />
        <Skeleton className="h-10 w-28 sm:w-40" />
        <Skeleton className="hidden h-10 w-40 sm:block" />
        <Skeleton className="ml-auto hidden h-10 w-28 lg:block" />
      </div>
      <div className="space-y-2.5 sm:space-y-px sm:overflow-hidden sm:rounded-lg sm:border sm:border-border/60">
        {Array.from({ length: rows }, (_, index) => (
          <Skeleton key={index} className="h-24 w-full rounded-xl sm:h-11 sm:rounded-none" />
        ))}
      </div>
    </div>
  );
}

/** A record in outline: its figures, its facts, its table. */
export function PoRecordSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <Skeleton className="h-[7.5rem] w-full rounded-2xl sm:h-[4.25rem]" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Skeleton className="h-52 rounded-2xl lg:col-span-2" />
        <Skeleton className="h-52 rounded-2xl" />
      </div>
      <Skeleton className="h-72 w-full rounded-2xl" />
    </div>
  );
}

/** A form in outline: its details, its items, its totals. */
export function PoFormSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <Skeleton className="h-56 w-full rounded-2xl" />
      <Skeleton className="h-72 w-full rounded-2xl" />
      <Skeleton className="h-40 w-full rounded-2xl" />
    </div>
  );
}
