"use client";

/**
 * MVAC's page furniture: the main wrapper, the loading shape and the tiles its two hubs are made of.
 *
 * No access, no project and a project that could not be read are said by `supplyGate`, in the words
 * the other supply stages use.
 */

import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export {
  JmcNavCard as MvacNavCard,
  JmcNavCardGrid as MvacNavCardGrid,
} from "@/components/jmc/jmc-page-shell";

/** The rhythm every Project Management screen uses. */
export const MVAC_MAIN_CLASS = "min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6";


export function MvacPageShell({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <main className={cn(MVAC_MAIN_CLASS, className)}>{children}</main>;
}

export function MvacLoadingState({ blocks = 1 }: { blocks?: number }) {
  return (
    <main className={MVAC_MAIN_CLASS} aria-busy="true" aria-label="Loading">
      <Skeleton className="h-9 w-64" />
      {Array.from({ length: blocks }).map((_, index) => (
        <Skeleton key={index} className="h-80 w-full" />
      ))}
    </main>
  );
}
