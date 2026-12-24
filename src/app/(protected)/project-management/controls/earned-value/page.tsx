"use client";

/** Earned value: the plan, the work done and the money spent, held against each other for a date. */

import { LineChart as LineChartIcon } from "lucide-react";
import type { ReactNode } from "react";
import { PlanPage, PlanStripSkeleton } from "@/components/project-management/controls/baseline-frame";
import { useToday } from "@/components/project-management/controls/controls-ui";
import { useEarnedValueData } from "@/components/project-management/controls/earned-value-data";
import { EarnedValueView } from "@/components/project-management/controls/earned-value-view";
import { PmAccessDenied, PmLoadError, PmSelectProject } from "@/components/project-management/pm-page-states";
import { Skeleton } from "@/components/ui/skeleton";

export default function EarnedValuePage() {
  const today = useToday();
  const data = useEarnedValueData(today);
  const frame = (children: ReactNode) => (
    <PlanPage title="Earned value" icon={LineChartIcon} project={data.project}>
      {children}
    </PlanPage>
  );

  if (data.isLoading) return frame(<EarnedValueSkeleton />);
  if (!data.project) return frame(<PmSelectProject what="see its earned value" />);
  if (!data.rights.view) return frame(<PmAccessDenied what="view earned value" />);
  if (!data.isLoaded) {
    return frame(
      <PmLoadError
        message="Earned value could not be loaded. Check the connection and try again."
        onRetry={data.reload}
        retrying={data.isReloading}
      />,
    );
  }
  return <EarnedValueView data={data} today={today} />;
}

function EarnedValueSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading earned value">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border/60 bg-card px-4 py-3 shadow-sm">
        <Skeleton className="h-9 w-60 max-w-full" />
        <Skeleton className="h-4 w-48 sm:ml-auto" />
      </div>
      <PlanStripSkeleton count={12} className="sm:grid-cols-3 xl:grid-cols-6" />
      <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5">
        <Skeleton className="mb-3 h-5 w-56" />
        <Skeleton className="h-72 w-full sm:h-80" />
      </div>
    </div>
  );
}
