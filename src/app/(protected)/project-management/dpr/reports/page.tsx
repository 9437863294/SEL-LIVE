"use client";

/**
 * Daily Progress reports. The screen is `DprReportsView`
 * (`components/project-management/dpr/reports-view.tsx`), which takes its data as props; this page
 * checks access, loads the project's register and hands it over.
 */

import { useSearchParams } from "next/navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { DPR_PERMISSION_RESOURCE } from "@/lib/project-management-dpr";
import { useDprData } from "@/components/project-management/dpr/use-dpr-data";
import {
  DprAccessDenied,
  DprLoadingState,
  DprProjectNotFound,
} from "@/components/project-management/dpr/dpr-shell";
import { DprReportsView, isDprReportViewId } from "@/components/project-management/dpr/reports-view";

export default function DprReportsPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  // A link can open a report straight away: `?view=forecast`.
  const requestedView = searchParams?.get("view");
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = !isAuthLoading && can("View", DPR_PERMISSION_RESOURCE);
  // Taking the figures away as a file is DPR › Export, not merely being able to read them.
  const canExport = !isAuthLoading && can("Export", DPR_PERMISSION_RESOURCE);
  const data = useDprData(mappingId, canView);

  if (isAuthLoading || data.isResolving) return <DprLoadingState blocks={2} />;
  if (!canView) {
    return <DprAccessDenied description="You do not have permission to view daily progress." />;
  }
  if (data.notFound) {
    return (
      <DprProjectNotFound
        description="Return to Project Management and choose a project before opening these reports."
        href="/project-management"
      />
    );
  }
  return (
    <DprReportsView
      data={data}
      mappingId={mappingId}
      canExport={canExport}
      initialView={isDprReportViewId(requestedView) ? requestedView : undefined}
    />
  );
}
