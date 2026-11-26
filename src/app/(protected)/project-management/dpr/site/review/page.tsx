"use client";

/**
 * Site progress › Review & push — Head Office's queue of the site's daily entries, window by window
 * of the main DPR's recording schedule, and the push of each window's totals onto the DPR sheet
 * (the user's specification, 2026-11-26).
 *
 * This page resolves the project and the permissions (Site progress › View to open it, Review to
 * approve, return and push, Reopen to send a pushed day back) and does the writes
 * (`useDprSiteActions`); the screen itself is the props-only `DprSiteReviewView`. The scope and the
 * window open live in the URL (`scope`, `day`), so a refresh or a shared link lands on the same
 * window.
 */

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { nanoid } from "nanoid";
import { DPR_SCOPES, parseIsoDate, type DprScope } from "@/lib/project-management-dpr";
import { useDprData } from "@/components/project-management/dpr/use-dpr-data";
import { useDprSiteData } from "@/components/project-management/dpr/use-dpr-site-data";
import { useDprSiteActions } from "@/components/project-management/dpr/use-dpr-site-actions";
import { DPR_SITE_PATHS, useDprSitePermissions } from "@/components/project-management/dpr/site-shared";
import { DprSiteReviewView } from "@/components/project-management/dpr/site-review-view";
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

const REVIEW_TAB = DPR_TABS.find((tab) => tab.key === "siteReview")!;

export default function SiteReviewPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const permissions = useDprSitePermissions();
  const mappingIdParam = searchParams?.get("project") ?? "";
  const data = useDprData(mappingIdParam, permissions.canView);
  const site = useDprSiteData(data.globalProjectId, permissions.canView);
  const actions = useDprSiteActions({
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
  // Fixed for the life of the screen, so the queue and the window agree across midnight.
  const [today] = useState(todayIso);

  const initialScope = searchParams?.get("scope");
  const [scope, setScope] = useState<DprScope>(
    DPR_SCOPES.includes(initialScope as DprScope) ? (initialScope as DprScope) : "Civil",
  );
  /** The window asked for (any day in it). Until one is, the screen opens on its default window. */
  const [batchDay, setBatchDay] = useState<string | null>(() => {
    const day = searchParams?.get("day") ?? "";
    return parseIsoDate(day) ? day : null;
  });

  const change = (next: { scope?: DprScope; batchDay?: string | null }) => {
    const nextScope = next.scope ?? scope;
    // Another scope starts on its own default window, unless a window is given with it.
    const nextDay =
      next.batchDay !== undefined ? next.batchDay : next.scope && next.scope !== scope ? null : batchDay;
    setScope(nextScope);
    setBatchDay(nextDay);
    if (!data.mappingId) return;
    const query: Record<string, string> = { scope: nextScope };
    if (nextDay) query.day = nextDay;
    router.replace(dprHref(DPR_SITE_PATHS.review, data.mappingId, query), { scroll: false });
  };

  if (permissions.isLoading || data.isResolving) return <DprLoadingState blocks={2} />;
  if (!permissions.canView) {
    return <DprAccessDenied description="You do not have permission to view site progress." />;
  }
  if (data.notFound) {
    return (
      <DprProjectNotFound
        description="Return to Project Management and choose a project before reviewing site progress."
        href="/project-management"
      />
    );
  }

  return (
    <DprPageShell>
      <DprReportsHero
        mappingId={data.mappingId}
        projectName={data.projectName}
        title={REVIEW_TAB.label}
        description={REVIEW_TAB.description}
        icon={REVIEW_TAB.icon}
        band="rose"
      />
      {data.loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{data.loadError}</CardContent>
        </Card>
      ) : null}
      <DprSiteReviewView
        data={data}
        site={site}
        mappingId={data.mappingId}
        scope={scope}
        batchDay={batchDay}
        onChange={change}
        canReview={permissions.canReview}
        canReopen={permissions.canReopen}
        canViewMain={permissions.canViewMain}
        onApprove={actions.approveEntries}
        onReturn={actions.returnEntry}
        onReopen={actions.reopenEntry}
        onPush={actions.pushWindow}
        newLineId={nanoid}
        today={today}
      />
    </DprPageShell>
  );
}
