"use client";

/**
 * Site targets — each month's targets from Projections, broken down for the site to record against
 * (Site progress, `project-management-dpr-site.ts`).
 *
 * The screen itself is the props-only `DprSiteTargetsView`
 * (`components/project-management/dpr/site-targets-view.tsx`). This page resolves the project and
 * the Site progress permissions and keeps the month and scope in the URL so a refresh or a shared link
 * lands in the same place. Each item's breakdown is edited on a page of its own
 * (`dpr/site/targets/breakdown`), which does the writes.
 */

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DPR_SCOPES, type DprScope } from "@/lib/project-management-dpr";
import { dprMonthOf, isDprMonth } from "@/lib/project-management-dpr-site";
import { useDprData } from "@/components/project-management/dpr/use-dpr-data";
import { useDprSiteData } from "@/components/project-management/dpr/use-dpr-site-data";
import { DPR_SITE_PATHS, useDprSitePermissions } from "@/components/project-management/dpr/site-shared";
import { DprSiteTargetsView } from "@/components/project-management/dpr/site-targets-view";
import {
  DPR_TABS,
  DprAccessDenied,
  DprLoadingState,
  DprPageShell,
  DprProjectNotFound,
  dprHref,
  todayIso,
} from "@/components/project-management/dpr/dpr-shell";
import { DprReportsHero } from "@/components/project-management/dpr/reports-hero";
import { Card, CardContent } from "@/components/ui/card";

const TAB = DPR_TABS.find((tab) => tab.key === "siteTargets")!;

export default function SiteTargetsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const permissions = useDprSitePermissions();
  const mappingIdParam = searchParams?.get("project") ?? "";
  const data = useDprData(mappingIdParam, permissions.canView);
  const site = useDprSiteData(data.globalProjectId, permissions.canView);
  // Fixed for the life of the screen, so "this month" does not move under the user at midnight.
  const [today] = useState(todayIso);
  const thisMonth = dprMonthOf(today);

  const [month, setMonth] = useState(() => {
    const fromUrl = searchParams?.get("month") ?? "";
    return isDprMonth(fromUrl) ? fromUrl : thisMonth;
  });
  const [scope, setScope] = useState<DprScope | "All">(() => {
    const fromUrl = searchParams?.get("scope") ?? "";
    return DPR_SCOPES.includes(fromUrl as DprScope) ? (fromUrl as DprScope) : "All";
  });

  /** Month and scope live in the URL too; this month and All scopes are the defaults, left out. */
  const change = (next: { month?: string; scope?: DprScope | "All" }) => {
    const nextMonth = next.month ?? month;
    const nextScope = next.scope ?? scope;
    setMonth(nextMonth);
    setScope(nextScope);
    const query: Record<string, string> = {};
    if (nextMonth !== thisMonth) query.month = nextMonth;
    if (nextScope !== "All") query.scope = nextScope;
    router.replace(dprHref(DPR_SITE_PATHS.targets, data.mappingId || mappingIdParam, query), { scroll: false });
  };

  if (permissions.isLoading || data.isResolving) return <DprLoadingState blocks={2} />;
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
    <DprPageShell>
      <DprReportsHero
        mappingId={data.mappingId}
        projectName={data.projectName}
        title={TAB.label}
        description={TAB.description}
        icon={TAB.icon}
        band="violet"
      />
      {data.loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{data.loadError}</CardContent>
        </Card>
      ) : null}
      <DprSiteTargetsView
        data={data}
        site={site}
        mappingId={data.mappingId}
        month={month}
        scope={scope}
        onChange={change}
        canBreakDown={permissions.canBreakDown}
        canViewMain={permissions.canViewMain}
        today={today}
      />
    </DprPageShell>
  );
}
