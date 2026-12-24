"use client";

/**
 * What a Manufacturing Clearance or Inspection page shows while it cannot show its content: an
 * outline while access and the project are being worked out, then no access, a project that could not
 * be read, or none chosen. The page's own title and back arrow are there from the start.
 */

import type { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { McPageShell } from "@/components/mc/mc-page-shell";
import {
  PmAccessDenied,
  PmLoadError,
  PmSelectProject,
} from "@/components/project-management/pm-page-states";
import { Skeleton } from "@/components/ui/skeleton";

/** What the module's `use…HostContext` hooks say about the open project. */
export interface GateProject {
  isResolving: boolean;
  /** The project could not be read. Checked before `notFound`, which is true then as well. */
  failed: boolean;
  notFound: boolean;
  retry: () => void;
}

/** The page to show instead of the content, or null when the content can be shown. */
export function pageGate({
  header,
  isAuthLoading,
  allowed,
  permission,
  project,
  purpose,
  skeleton,
}: {
  /** The page's `PageHeader`, without the actions that need the content. */
  header: ReactNode;
  isAuthLoading: boolean;
  allowed: boolean;
  /** Completes "You do not have permission to …". */
  permission: string;
  project: GateProject;
  /** Completes "Choose a project to …". */
  purpose: string;
  skeleton: ReactNode;
}): ReactNode {
  let instead: ReactNode = null;
  if (isAuthLoading || project.isResolving) instead = skeleton;
  else if (!allowed) instead = <PmAccessDenied what={permission} />;
  else if (project.failed) {
    instead = (
      <PmLoadError
        message="The project could not be opened. Check the internet, then try again."
        onRetry={project.retry}
      />
    );
  } else if (project.notFound) instead = <PmSelectProject what={purpose} />;

  if (!instead) return null;
  return (
    <McPageShell>
      {header}
      {instead}
    </McPageShell>
  );
}

/** Something the person should know before going on; not an error. */
export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 break-words">{children}</p>
    </div>
  );
}

/** A register in outline: its figures, its filters, its rows. */
export function RegisterSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <Skeleton className="h-[7.5rem] w-full rounded-2xl sm:h-[4.25rem]" />
      <div className="flex gap-2">
        <Skeleton className="h-10 min-w-0 flex-1 sm:w-64 sm:flex-none" />
        <Skeleton className="h-10 w-28 sm:w-40" />
        <Skeleton className="hidden h-10 w-40 sm:block" />
        <Skeleton className="ml-auto hidden h-10 w-28 lg:block" />
      </div>
      <div className="space-y-2.5 sm:space-y-px sm:overflow-hidden sm:rounded-lg sm:border sm:border-border/60">
        {Array.from({ length: rows }, (_, index) => (
          <Skeleton key={index} className="h-28 w-full rounded-xl sm:h-11 sm:rounded-none" />
        ))}
      </div>
    </div>
  );
}

/** A clearance or call form in outline: its details, then the lines to choose from. */
export function DocumentFormSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <Skeleton className="h-64 w-full rounded-2xl sm:h-44" />
      <Skeleton className="h-10 w-full sm:w-64" />
      <LinesSkeleton />
    </div>
  );
}

/** Only the lines of a form, while the purchase orders are still being read. */
export function LinesSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div
      role="status"
      aria-label="Loading the purchase order lines"
      className="space-y-2.5 sm:space-y-px sm:overflow-hidden sm:rounded-lg sm:border sm:border-border/60"
    >
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-32 w-full rounded-xl sm:h-11 sm:rounded-none" />
      ))}
    </div>
  );
}

/** A dashboard in outline: figures under their captions, the bars for each unit, two charts. */
export function DashboardSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      {["first", "second"].map((strip) => (
        <div key={strip} className="space-y-2">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-[11rem] w-full rounded-2xl sm:h-[7.5rem] 2xl:h-[4.25rem]" />
        </div>
      ))}
      <Skeleton className="h-36 w-full rounded-2xl" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Skeleton className="h-[16.25rem] w-full rounded-xl" />
        <Skeleton className="h-[16.25rem] w-full rounded-xl" />
      </div>
    </div>
  );
}

/** The approval workflow in outline, as its editor draws itself while it loads. */
export function WorkflowSkeleton() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading">
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  );
}
