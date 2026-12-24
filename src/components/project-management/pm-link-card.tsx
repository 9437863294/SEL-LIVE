/**
 * The card that opens another page: an icon, the page's name, and a line saying what is there.
 *
 * The main settings hub and the Settings and Reports hub of every sub-module draw this one card, so
 * they look alike and the line is never cut on one of them. Presentation only.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight, Lock, type LucideIcon } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const CARD = "flex h-full items-start gap-3.5 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5";
const GRID = "grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3";

export interface PmLinkCardProps {
  title: string;
  description: string;
  href: string;
  icon: LucideIcon;
  /** Shown but not opened: the person has no right to the page. */
  disabled?: boolean;
}

export function PmLinkCard({ title, description, href, icon: Icon, disabled }: PmLinkCardProps) {
  const inside = (
    <>
      <span
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-700"
        aria-hidden="true"
      >
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold tracking-tight text-foreground">{title}</span>
        <span className="mt-0.5 block text-sm text-muted-foreground">{description}</span>
        {disabled ? (
          <span className="mt-1 block text-xs font-medium text-muted-foreground">You have no right to open this</span>
        ) : null}
      </span>
    </>
  );

  if (disabled) {
    return (
      <div className={cn(CARD, "bg-muted/40")}>
        {inside}
        <Lock className="mt-3 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </div>
    );
  }

  return (
    <Link
      href={href}
      className={cn(
        CARD,
        "group no-underline transition-colors hover:border-violet-300 dark:hover:border-violet-500/50",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      {inside}
      <ChevronRight
        className="mt-3 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
        aria-hidden="true"
      />
    </Link>
  );
}

/** The grid the cards sit in. `label` names the group for a screen reader. */
export function PmLinkCardGrid({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className={GRID} role={label ? "group" : undefined} aria-label={label}>
      {children}
    </div>
  );
}

/** Stands in for one card while the page works out what to show. */
export function PmLinkCardSkeleton() {
  return <Skeleton className="h-[5.25rem] rounded-2xl" />;
}
