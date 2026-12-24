"use client";

/**
 * Project Management's page furniture, for the JMC screens.
 *
 * The JMC pages arrived from Billing Recon carrying its look — bare `w-full px-4 sm:px-6 lg:px-8`
 * containers, plain headings, no gradient chip, its own ad-hoc loading and denied states. Sitting
 * next to MDCC, GRN, Inspections and MVAC that reads as a different application.
 *
 * Every Project Management operational screen is built from the same four parts: a full-height
 * `main` with consistent padding and rhythm, a header row of back-arrow + gradient icon chip +
 * title + muted subtitle, a skeleton while loading, and Card-based Access Denied / Select-a-project
 * states. This module is those parts, so the eight JMC screens adopt them by composition rather
 * than by eight separate hand-copies that drift.
 *
 * Nothing here holds state or fetches — it is presentation only, so a screen keeps owning its own
 * data, permissions and guards.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FolderOpen, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PmLinkCardGrid, PmLinkCardSkeleton } from "@/components/project-management/pm-link-card";
import { PmStateCard } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { cn } from "@/lib/utils";

/** The rhythm every Project Management screen uses. */
export const JMC_MAIN_CLASS = "min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6";
const JMC_MAIN_FLAT_CLASS = "min-h-[calc(100dvh-4rem)] p-4 sm:p-6";

/** The standard main wrapper, so callers never re-type the rhythm classes. */
export function JmcPageShell({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <main className={cn(JMC_MAIN_CLASS, className)}>{children}</main>;
}

/** Project Management's loading shape: a title bar and one large block. */
export function JmcLoadingState({ blocks = 1 }: { blocks?: number }) {
  return (
    <main className={JMC_MAIN_CLASS}>
      <Skeleton className="h-9 w-64" />
      {Array.from({ length: blocks }).map((_, index) => (
        <Skeleton key={index} className="h-80 w-full" />
      ))}
    </main>
  );
}

/** Card-grid loading shape, for the hub-style screens that render tiles rather than a table. */
export function JmcCardGridLoadingState({ tiles = 6 }: { tiles?: number }) {
  return (
    <main className={JMC_MAIN_CLASS}>
      <Skeleton className="h-9 w-64" />
      <PmLinkCardGrid>
        {Array.from({ length: tiles }).map((_, index) => (
          <PmLinkCardSkeleton key={index} />
        ))}
      </PmLinkCardGrid>
    </main>
  );
}

export function JmcAccessDenied({
  title,
  description = "You do not have permission to view this module.",
}: {
  /** The page's own title, so a refused page still says which one it is and has its way back. */
  title?: string;
  description?: string;
}) {
  const project = useSearchParams()?.get("project");
  const back = useBackNavigation(`/project-management${project ? `?project=${encodeURIComponent(project)}` : ""}`, {
    fallbackLabel: "Back to Project Management",
  });
  return (
    <main className={title ? JMC_MAIN_CLASS : JMC_MAIN_FLAT_CLASS}>
      {title ? (
        <PageHeader title={title} backHref={back.href} backLabel={back.label} onBackClick={back.onClick} />
      ) : null}
      <PmStateCard icon={ShieldAlert} tone="danger" title="Access denied" text={description} />
    </main>
  );
}

/** Shown when `?project=` is missing or names a mapping that no longer resolves. */
export function JmcProjectNotFound({
  description = "Return to Project Management and choose a project before opening JMC.",
  href = "/project-management/civil",
  label = "Select project",
}: {
  description?: string;
  href?: string;
  label?: string;
}) {
  return (
    <main className={JMC_MAIN_FLAT_CLASS}>
      <PmStateCard
        icon={FolderOpen}
        title="Select a project first"
        text={description}
        action={
          <Button asChild>
            <Link href={href}>{label}</Link>
          </Button>
        }
      />
    </main>
  );
}

/**
 * A card that opens another page of the module: Project Management's own (`pm-link-card.tsx`), which
 * its main settings hub draws too.
 */
export { PmLinkCard as JmcNavCard, PmLinkCardGrid as JmcNavCardGrid } from "@/components/project-management/pm-link-card";
