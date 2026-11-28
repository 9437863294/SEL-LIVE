"use client";

/**
 * Site progress › Items › one item's sub-items — a page of its own (the user, 2026-11-26: "this
 * should be in a new page"; 2026-11-27: "adding subitem should be like this"), opened from the items
 * list.
 *
 * The screen itself is the props-only `DprSiteBreakdownEditor`
 * (`components/project-management/dpr/site-breakdown-editor.tsx`), over the site register — the
 * site's own items and projections (`useDprSiteRegister`). This page resolves the project and the
 * Site progress permissions, reads the item from the URL (`?project=&item=<site item id>&month=YYYY-MM`
 * — the month only for the figures, this month without one), saves through `useDprSiteActions`, and
 * takes the way back to the items.
 */

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { dprMonthOf, isDprMonth } from "@/lib/project-management-dpr-site";
import { useDprData } from "@/components/project-management/dpr/use-dpr-data";
import { useDprSiteData } from "@/components/project-management/dpr/use-dpr-site-data";
import { useDprSiteRegister } from "@/components/project-management/dpr/use-dpr-site-register";
import { useDprSiteActions } from "@/components/project-management/dpr/use-dpr-site-actions";
import { DPR_SITE_PATHS, useDprSitePermissions } from "@/components/project-management/dpr/site-shared";
import { DprSiteBreakdownEditor } from "@/components/project-management/dpr/site-breakdown-editor";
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

export default function SiteItemSubItemsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const permissions = useDprSitePermissions();
  const mappingIdParam = searchParams?.get("project") ?? "";
  const data = useDprData(mappingIdParam, permissions.canView);
  const site = useDprSiteData(data.globalProjectId, permissions.canView);
  const register = useDprSiteRegister(data, site);
  const { saveBreakdown } = useDprSiteActions({
    globalProjectId: data.globalProjectId,
    projectName: data.projectName,
    reloadSite: site.reload,
    access: {
      canRecord: permissions.canRecord,
      canBreakDown: permissions.canBreakDown,
      canReopen: permissions.canReopen,
    },
  });
  // Fixed for the life of the screen, so "this month" does not move under the user at midnight.
  const [today] = useState(todayIso);
  const monthParam = searchParams?.get("month") ?? "";
  const month = isDprMonth(monthParam) ? monthParam : dprMonthOf(today);
  const itemId = searchParams?.get("item") ?? "";

  const backToItems = () => router.push(dprHref(DPR_SITE_PATHS.targets, data.mappingId || mappingIdParam, { view: "items" }));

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

  const item = site.items.find((candidate) => candidate.id === itemId) ?? null;
  const title = item ? `Sub-items of ${item.slNo || "the item"}` : "Sub-items";

  return (
    <DprPageShell>
      <DprReportsHero
        mappingId={data.mappingId}
        projectName={data.projectName}
        title={title}
        description={TAB.description}
        icon={TAB.icon}
        band="violet"
      />
      {register.loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{register.loadError}</CardContent>
        </Card>
      ) : null}
      <DprSiteBreakdownEditor
        data={register}
        site={site}
        month={month}
        itemId={itemId}
        canBreakDown={permissions.canBreakDown}
        onSave={saveBreakdown}
        onBack={backToItems}
      />
    </DprPageShell>
  );
}
