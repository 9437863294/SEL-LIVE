"use client";

/**
 * Site progress › Reports (the user, 2026-11-28: "where is report, if not available make all the
 * possible reports") — item progress, plan vs actual, day by day, manpower, plant, delays and
 * recording, over the site's own items, projections and daily entries.
 *
 * The screen itself is the props-only `DprSiteReportsView`
 * (`components/project-management/dpr/site-reports-view.tsx`). This page resolves the project and the
 * Site progress permissions (View opens it; Export takes a report away as CSV) and loads the records.
 *
 * The site's records are one copy shared by every site screen, read once and kept while the person
 * moves between them; only a save made in this tab reads them again. Reports only reads, and is what
 * the office opens to see what the site submitted from its phones (the user, 2026-12-16: "this page
 * is not updated with the data") — so it reads them again on opening, and on coming back to the
 * browser tab, once they are more than 30 seconds old (`useDprSiteRefreshWhenStale`), keeping the
 * figures on screen meanwhile; and Refresh reads them at once.
 */

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useDprData } from "@/components/project-management/dpr/use-dpr-data";
import { useDprSiteData, useDprSiteRefreshWhenStale } from "@/components/project-management/dpr/use-dpr-site-data";
import { useDprSiteRegister } from "@/components/project-management/dpr/use-dpr-site-register";
import { useDprSitePermissions } from "@/components/project-management/dpr/site-shared";
import { DprSiteReportsView, type DprSiteReportView } from "@/components/project-management/dpr/site-reports-view";
import {
  DprAccessDenied,
  DprLoadingState,
  DprProjectNotFound,
  todayIso,
} from "@/components/project-management/dpr/dpr-shell";

const VIEWS: readonly DprSiteReportView[] = ["progress", "trend", "daily", "manpower", "plant", "delays", "recording"];

export default function SiteReportsPage() {
  const searchParams = useSearchParams();
  const permissions = useDprSitePermissions();
  const mappingIdParam = searchParams?.get("project") ?? "";
  const data = useDprData(mappingIdParam, permissions.canView);
  const site = useDprSiteData(data.globalProjectId, permissions.canView);
  const register = useDprSiteRegister(data, site);
  // Fixed for the life of the screen, so the figures to date agree across midnight.
  const [today] = useState(todayIso);
  const viewParam = searchParams?.get("view") ?? "";
  const initialView = VIEWS.includes(viewParam as DprSiteReportView) ? (viewParam as DprSiteReportView) : "progress";

  // Read the shared copy again when it is stale: on opening, and on coming back to the tab.
  useDprSiteRefreshWhenStale(site);

  if (permissions.isLoading || data.isResolving) return <DprLoadingState blocks={3} />;
  if (!permissions.canView) {
    return <DprAccessDenied description="You do not have permission to view site progress." />;
  }
  if (data.notFound) {
    return (
      <DprProjectNotFound
        description="Return to Project Management and choose a project before opening site progress."
        href="/project-management"
      />
    );
  }

  return (
    <DprSiteReportsView
      register={register}
      site={site}
      mappingId={data.mappingId || mappingIdParam}
      canExport={permissions.canExport}
      today={today}
      initialView={initialView}
      refresh={{ readAt: site.loadedAt, refreshing: site.isRefreshing, onRefresh: () => void site.reload() }}
    />
  );
}
