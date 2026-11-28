"use client";

/**
 * Site progress › Items › Add items — a page of its own (the user, 2026-11-27, of the add dialog:
 * "this should be in a new page where i can add multiple items and also able to add subitems over
 * there"), opened from the items list.
 *
 * The screen itself is the props-only `DprSiteItemsAdd`
 * (`components/project-management/dpr/site-items-add.tsx`). This page resolves the project and the
 * Site progress permissions, reads the scope to start in and whether to open the paste dialog from
 * the URL (`?project=&scope=Civil&paste=1`), saves through `useDprSiteActions` (every item and its
 * sub-items in one batch), and takes the way back to the items or on to an item already added.
 */

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DPR_SCOPES, type DprScope } from "@/lib/project-management-dpr";
import { dprMonthOf } from "@/lib/project-management-dpr-site";
import { useDprData } from "@/components/project-management/dpr/use-dpr-data";
import { useDprSiteData } from "@/components/project-management/dpr/use-dpr-site-data";
import { useDprSiteRegister } from "@/components/project-management/dpr/use-dpr-site-register";
import { useDprSiteActions } from "@/components/project-management/dpr/use-dpr-site-actions";
import { DPR_SITE_PATHS, useDprSitePermissions } from "@/components/project-management/dpr/site-shared";
import { DprSiteItemsAdd } from "@/components/project-management/dpr/site-items-add";
import { dprSiteBreakdownHref } from "@/components/project-management/dpr/site-breakdown-editor";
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

const TAB = DPR_TABS.find((tab) => tab.key === "siteTargets")!;

export default function SiteItemsAddPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const permissions = useDprSitePermissions();
  const mappingIdParam = searchParams?.get("project") ?? "";
  const data = useDprData(mappingIdParam, permissions.canView);
  const site = useDprSiteData(data.globalProjectId, permissions.canView);
  const register = useDprSiteRegister(data, site);
  const { addItems } = useDprSiteActions({
    globalProjectId: data.globalProjectId,
    projectName: data.projectName,
    reloadSite: site.reload,
    access: {
      canRecord: permissions.canRecord,
      canBreakDown: permissions.canBreakDown,
      canReopen: permissions.canReopen,
    },
  });
  // Fixed for the life of the screen, so the checks agree across midnight.
  const [today] = useState(todayIso);
  const scopeParam = searchParams?.get("scope") ?? "";
  const scope = DPR_SCOPES.includes(scopeParam as DprScope) ? (scopeParam as DprScope) : null;
  const mappingId = data.mappingId || mappingIdParam;

  const backToItems = () =>
    router.push(dprHref(DPR_SITE_PATHS.targets, mappingId, { view: "items", ...(scope ? { scope } : {}) }));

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
        title="Add items"
        description={TAB.description}
        icon={TAB.icon}
        band="violet"
      />
      <DprSiteItemsAdd
        data={register}
        site={site}
        // The project's own BOQ (the main register, not the site's), to link an item to a line if wished.
        boqLines={data.boqLines}
        boqLoading={data.isLoading}
        initialScope={scope ?? "Civil"}
        initialPaste={searchParams?.get("paste") === "1"}
        month={dprMonthOf(today)}
        canBreakDown={permissions.canBreakDown}
        onSave={addItems}
        onBack={backToItems}
        onOpenItem={(itemId) => router.push(dprSiteBreakdownHref(mappingId, { itemId }))}
      />
    </DprPageShell>
  );
}
