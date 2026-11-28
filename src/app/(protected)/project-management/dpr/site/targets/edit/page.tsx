"use client";

/**
 * Site progress › Items › Edit item — a page of its own, laid out as Add items (the user,
 * 2026-11-28: "make edit also a page like add"), opened from the pencil on an item's row.
 *
 * The screen itself is the props-only `DprSiteItemEdit`
 * (`components/project-management/dpr/site-item-edit.tsx`). This page resolves the project and the
 * Site progress permissions, reads the item from the URL (`?project=&item=<site item id>&scope=` —
 * the scope only to go back to the list as it was), saves through `useDprSiteActions` (the item and
 * its sub-items in one batch), and takes the way back to the items.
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
import { DprSiteItemEdit } from "@/components/project-management/dpr/site-item-edit";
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

export default function SiteItemEditPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const permissions = useDprSitePermissions();
  const mappingIdParam = searchParams?.get("project") ?? "";
  const data = useDprData(mappingIdParam, permissions.canView);
  const site = useDprSiteData(data.globalProjectId, permissions.canView);
  const register = useDprSiteRegister(data, site);
  const { saveItem } = useDprSiteActions({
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
  const itemId = searchParams?.get("item") ?? "";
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

  const item = site.items.find((candidate) => candidate.id === itemId) ?? null;

  return (
    <DprPageShell>
      <DprReportsHero
        mappingId={data.mappingId}
        projectName={data.projectName}
        title={item ? `Edit item ${item.slNo}`.trim() : "Edit item"}
        description={TAB.description}
        icon={TAB.icon}
        band="violet"
      />
      <DprSiteItemEdit
        data={register}
        site={site}
        // The project's own BOQ (the main register, not the site's), to link the item to a line if wished.
        boqLines={data.boqLines}
        boqLoading={data.isLoading}
        itemId={itemId}
        month={dprMonthOf(today)}
        canBreakDown={permissions.canBreakDown}
        onSave={(request) => saveItem({ ...request, targets: site.targets })}
        onBack={backToItems}
      />
    </DprPageShell>
  );
}
