"use client";

/**
 * Site progress › Daily entry — where site staff enter each day's work against the month's
 * breakdown (`project-management-dpr-site.ts`). The view is `DprSiteEntryView`
 * (`components/project-management/dpr/site-entry-view.tsx`); this page resolves the project and
 * the Site Progress permissions, keeps the day's scope and date in the URL so a refresh or a shared
 * link opens the same day, and does the writes (`useDprSiteActions`).
 *
 * Site Progress is its own permission, so a site employee needs no DPR rights to be here.
 */

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DPR_SCOPES, parseIsoDate, type DprScope } from "@/lib/project-management-dpr";
import { useDprData } from "@/components/project-management/dpr/use-dpr-data";
import { useDprSiteData } from "@/components/project-management/dpr/use-dpr-site-data";
import { useDprSiteActions } from "@/components/project-management/dpr/use-dpr-site-actions";
import { DPR_SITE_PATHS, useDprSitePermissions } from "@/components/project-management/dpr/site-shared";
import { DprSiteEntryView } from "@/components/project-management/dpr/site-entry-view";
import {
  DprAccessDenied,
  DprLoadingState,
  DprProjectNotFound,
  dprHref,
  todayIso,
} from "@/components/project-management/dpr/dpr-shell";

export default function SiteDailyEntryPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const perms = useDprSitePermissions();

  const mappingIdParam = searchParams?.get("project") ?? "";
  const data = useDprData(mappingIdParam, perms.canView);
  const site = useDprSiteData(data.globalProjectId, perms.canView);
  const { saveEntry, deleteEntry } = useDprSiteActions({
    globalProjectId: data.globalProjectId,
    projectName: data.projectName,
    reloadSite: site.reload,
    reloadMain: data.reload,
    access: {
      canRecord: perms.canRecord,
      canBreakDown: perms.canBreakDown,
      canReview: perms.canReview,
      canReopen: perms.canReopen,
    },
  });

  // Fixed for the life of the screen, so the day and the recent-days strip agree across midnight.
  const [today] = useState(todayIso);
  const [scope, setScope] = useState<DprScope>(() => {
    const fromUrl = searchParams?.get("scope");
    return DPR_SCOPES.includes(fromUrl as DprScope) ? (fromUrl as DprScope) : "Civil";
  });
  const [date, setDate] = useState(() => {
    const fromUrl = searchParams?.get("date") ?? "";
    return parseIsoDate(fromUrl) ? fromUrl : todayIso();
  });

  /** The day's scope and date live in the URL too. A half-typed date stays out of it. */
  const changeSheet = (next: { scope?: DprScope; date?: string }) => {
    const nextScope = next.scope ?? scope;
    const nextDate = next.date !== undefined ? next.date : date;
    if (next.scope) setScope(next.scope);
    if (next.date !== undefined) setDate(next.date);
    if (data.mappingId && parseIsoDate(nextDate)) {
      router.replace(dprHref(DPR_SITE_PATHS.entry, data.mappingId, { scope: nextScope, date: nextDate }), {
        scroll: false,
      });
    }
  };

  if (perms.isLoading || data.isResolving) return <DprLoadingState blocks={2} />;
  if (!perms.canView) {
    return <DprAccessDenied description="You do not have permission to view site progress." />;
  }
  if (data.notFound) {
    return (
      <DprProjectNotFound
        description="Return to Project Management and choose a project before entering site progress."
        href="/project-management"
      />
    );
  }

  return (
    <DprSiteEntryView
      data={data}
      site={site}
      mappingId={data.mappingId}
      scope={scope}
      date={date}
      onSheetChange={changeSheet}
      canRecord={perms.canRecord}
      canReview={perms.canReview}
      canBreakDown={perms.canBreakDown}
      onSave={saveEntry}
      onDiscard={deleteEntry}
      today={today}
    />
  );
}
