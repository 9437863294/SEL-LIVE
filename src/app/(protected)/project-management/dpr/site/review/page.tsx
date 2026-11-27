"use client";

/**
 * Site progress › Review & push — Head Office's queue of the site's daily entries, window by window
 * of the main DPR's recording schedule, and the push of each window's totals onto the DPR sheet
 * (the user's specification, 2026-11-26).
 *
 * This page resolves the project and the permissions (Site progress › View to open it, Review to
 * approve, return and push, Reopen to send a pushed day back) and does the writes
 * (`useDprSiteActions`); the screen itself is the props-only `DprSiteReviewView`. It opens on the
 * log book of recording windows; a window opens on its own page. The window open lives in the URL
 * (`scope` and `day`; a `scope` alone filters the log book), so a refresh or a shared link — the site
 * log's, a DPR sheet's "From site progress" — lands on the same window.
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

  // The address names a window (scope and any day in it) to open it on its own page; a scope alone
  // filters the log book.
  const urlScope = searchParams?.get("scope");
  const urlDay = searchParams?.get("day") ?? "";
  const scopeFromUrl = DPR_SCOPES.includes(urlScope as DprScope) ? (urlScope as DprScope) : null;
  const [openWindow, setOpenWindow] = useState<{ scope: DprScope; day: string } | null>(() =>
    scopeFromUrl && parseIsoDate(urlDay) ? { scope: scopeFromUrl, day: urlDay } : null,
  );
  const [logScope, setLogScope] = useState<DprScope | "All">(() =>
    scopeFromUrl && !parseIsoDate(urlDay) ? scopeFromUrl : "All",
  );

  const logQuery = (next: DprScope | "All"): Record<string, string> => (next === "All" ? {} : { scope: next });
  const changeLogScope = (next: DprScope | "All") => {
    setLogScope(next);
    if (data.mappingId) router.replace(dprHref(DPR_SITE_PATHS.review, data.mappingId, logQuery(next)), { scroll: false });
  };
  const changeWindow = (next: { scope: DprScope; day: string } | null) => {
    setOpenWindow(next);
    if (!data.mappingId) return;
    router.replace(
      dprHref(DPR_SITE_PATHS.review, data.mappingId, next ? { scope: next.scope, day: next.day } : logQuery(logScope)),
      { scroll: true },
    );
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
        logScope={logScope}
        onLogScope={changeLogScope}
        openWindow={openWindow}
        onOpenWindow={changeWindow}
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
