"use client";

/**
 * Site targets › one item's breakdown — a page of its own (the user, 2026-11-26: the breakdown
 * dialog "should be in a new page"), opened from the Site targets list.
 *
 * The screen itself is the props-only `DprSiteBreakdownEditor`
 * (`components/project-management/dpr/site-breakdown-editor.tsx`). This page resolves the project and
 * the Site progress permissions, reads the month and the item from the URL
 * (`?project=&month=YYYY-MM&item=<boqItemId>&scope=` — the scope only to return to the list as it
 * was), does the writes through `useDprSiteActions`, and takes the way back to Site targets.
 */

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DPR_SCOPES, type DprScope } from "@/lib/project-management-dpr";
import { dprMonthOf, formatDprMonth, isDprMonth } from "@/lib/project-management-dpr-site";
import { useDprData } from "@/components/project-management/dpr/use-dpr-data";
import { useDprSiteData } from "@/components/project-management/dpr/use-dpr-site-data";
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

export default function SiteBreakdownPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const permissions = useDprSitePermissions();
  const mappingIdParam = searchParams?.get("project") ?? "";
  const data = useDprData(mappingIdParam, permissions.canView);
  const site = useDprSiteData(data.globalProjectId, permissions.canView);
  const { savePlan, deletePlan } = useDprSiteActions({
    globalProjectId: data.globalProjectId,
    projectName: data.projectName,
    reloadSite: site.reload,
    reloadMain: data.reload,
    access: {
      canRecord: permissions.canRecord,
      canBreakDown: permissions.canBreakDown,
      canReview: permissions.canReview,
      canReopen: permissions.canReopen,
    },
  });
  // Fixed for the life of the screen, so "this month" does not move under the user at midnight.
  const [today] = useState(todayIso);
  const thisMonth = dprMonthOf(today);
  const monthParam = searchParams?.get("month") ?? "";
  const month = isDprMonth(monthParam) ? monthParam : thisMonth;
  const boqItemId = searchParams?.get("item") ?? "";
  const scopeParam = searchParams?.get("scope") ?? "";
  const scope = DPR_SCOPES.includes(scopeParam as DprScope) ? (scopeParam as DprScope) : null;

  /** Back to the list, at the month and scope it was opened from (this month and All are its defaults). */
  const backToTargets = () => {
    const query: Record<string, string> = {};
    if (month !== thisMonth) query.month = month;
    if (scope) query.scope = scope;
    router.push(dprHref(DPR_SITE_PATHS.targets, data.mappingId || mappingIdParam, query));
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

  const item = data.boqItems.find((candidate) => candidate.id === boqItemId) ?? null;
  const slNo = item ? item.boqSlNo || item.erpSlNo || "" : "";
  const monthText = formatDprMonth(month);
  const title = `${permissions.canBreakDown ? "Break down" : "Breakdown of"}${slNo ? ` ${slNo}` : ""} · ${monthText}`;
  const description = item
    ? permissions.canBreakDown
      ? `Split ${slNo || "the item"}'s ${monthText} target into sub-items, and those into sub-items of their own, each with a quantity in ${item.unit || "the item's unit"}. The site enters its daily work against the lowest ones.`
      : `How ${slNo || "the item"}'s ${monthText} target is split for the site to record against.`
    : TAB.description;

  return (
    <DprPageShell>
      <DprReportsHero
        mappingId={data.mappingId}
        projectName={data.projectName}
        title={title}
        description={description}
        icon={TAB.icon}
        band="violet"
      />
      {data.loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{data.loadError}</CardContent>
        </Card>
      ) : null}
      <DprSiteBreakdownEditor
        data={data}
        site={site}
        month={month}
        boqItemId={boqItemId}
        canBreakDown={permissions.canBreakDown}
        onSavePlan={savePlan}
        onDeletePlan={deletePlan}
        onBack={backToTargets}
      />
    </DprPageShell>
  );
}
